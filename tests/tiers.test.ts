import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import {
  type Item,
  type Participant,
  type WorkInput,
  workCommand,
} from "../packages/contracts/work";
import { closedUnchecked, reportsOn } from "../packages/core/agentsPage";
import { ownerRows } from "../packages/core/attention";
import { contextPages } from "../packages/core/context";
import { fieldsOf, readyToDispatch } from "../packages/core/control";
import { focus } from "../packages/core/focus";
import { partsOf } from "../packages/core/issuePanel";
import { openCount } from "../packages/core/issuesPage";
import { moving, needsByProject, needsYou } from "../packages/core/now";
import { agentMark, chipState, inWork, stageText } from "../packages/core/project";
import { requirementRows } from "../packages/core/requirementPage";
import { facts, isTop, rollupOf, rollupWords, shownUnder, tasksOf } from "../packages/core/rollup";
import { paletteSearch } from "../packages/core/shell";
import { agentTasks, forgetProject, isAgentTask, perProject } from "../packages/core/tiers";
import { applyWork, blockedBy, workspace } from "../packages/core/work";
import { crewRow, titles as worksOf } from "./fixtures/crew";
import { noDefault } from "./fixtures/levels";
import { asRead } from "./fixtures/reports";

/* Synthetic projects only; agents are names on history entries (B59, ADR 0044). */
const base = new Date(2026, 2, 14, 12).getTime();
const at = (minutes: number) => new Date(base + minutes * 60_000);
const ms = (minutes: number) => at(minutes).getTime();
const rank = (id: string) => ["High", "Normal", "Low"].indexOf(id);
const agent = (name: string): Participant => ({ kind: "Agent", name });
const person = (name: string): Participant => ({ kind: "Human", name });

type Run = { min?: number; client?: string; by?: string };
type Make = Run & { creator?: Participant; suggest?: true };
/** A synthetic project that records work through the ordinary command path. */
class Build {
  p: Project;
  constructor(title: string) {
    const fields = { title, status: "Active", key: title.slice(0, 2).toUpperCase() };
    this.p = project.parse({
      ...fields,
      id: crypto.randomUUID(),
      revision: 1,
      history: [
        { before: null, after: fields, revision: 1, actor: "Owner", at: at(-600).toISOString() },
      ],
    });
  }
  run(action: WorkInput, { min = 0, client = "owner", by }: Run = {}, id = crypto.randomUUID()) {
    const cmd = workCommand.parse({
      projectId: this.p.id,
      requestId: id,
      expectedRevision: this.p.revision,
      action,
    });
    this.p = applyWork(this.p, cmd, client, at(min), by, noDefault);
    return this;
  }
  /** Create an item, an issue unless `fields` says otherwise, and return its ID. */
  add(fields: Record<string, unknown>, { creator, suggest, ...opts }: Make = {}) {
    const id = crypto.randomUUID();
    const action = {
      type: "create",
      fields: { kind: "Issue", ...fields },
      ...(creator ? { creator } : {}),
      ...(suggest ? { suggest } : {}),
    } as WorkInput;
    this.run(action, opts, id);
    return id;
  }
  item(id: string): Item {
    const found = workspace(this.p).items.get(id);
    if (!found) throw Error("missing");
    return found;
  }
  edit(id: string, fields: Partial<ReturnType<typeof fieldsOf>>, opts: Run = {}) {
    return this.run({ type: "edit", id, fields: { ...fieldsOf(this.item(id)), ...fields } }, opts);
  }
}
const builder = { client: "g1/s1", by: "Builder" };
/** What an agent writes through its grant: Hub records the agent, and the item names it. */
const asBuilder: Make = { ...builder, creator: agent("Builder") };

test("an agent's subtask under work is an agent task; everything else is the owner's (B59)", () => {
  const b = new Build("Synth");
  const area = b.add({ kind: "Epic", title: "Sound" });
  const issue = b.add({ title: "Tune resonance", parent: area });
  const task = b.add({ kind: "Subtask", title: "Measure", parent: issue }, asBuilder);
  const mine = b.add({ kind: "Subtask", title: "Order parts", parent: issue });
  // Hub records the agent on the entry, so a creator is not needed, and naming a person changes nothing.
  const unnamed = b.add({ kind: "Subtask", title: "Probe", parent: issue }, builder);
  const forged = b.add(
    { kind: "Subtask", title: "Not mine", parent: issue },
    { ...builder, creator: person("Owner") },
  );
  // Before schema 17 an agent's entry said Owner; its item still names the agent.
  const legacyIssue = b.add({ title: "Check limits" }, { creator: agent("Planner") });
  const legacyTask = b.add(
    { kind: "Subtask", title: "Old step", parent: issue },
    { creator: agent("Planner") },
  );
  // An issue an agent files is the owner's to see, as is a subtask straight under an area.
  const filed = b.add({ title: "Clips at 5 V" }, asBuilder);
  const stray = b.add({ kind: "Subtask", title: "Stray step", parent: area }, asBuilder);
  // A suggestion goes to triage, whatever made it.
  const idea = b.add(
    { kind: "Subtask", title: "Ladder variant", parent: issue },
    { ...asBuilder, suggest: true },
  );
  // Tier does not pass down: the owner's step under an agent task stays the owner's.
  const nested = b.add({ kind: "Subtask", title: "Log readings", parent: task }, asBuilder);
  const below = b.add({ kind: "Subtask", title: "Calibrate", parent: task });
  const tier = (id: string) => (isAgentTask(b.p, id) ? "agent" : "owner");
  expect(
    Object.fromEntries(
      Object.entries({
        area,
        issue,
        task,
        mine,
        unnamed,
        forged,
        legacyIssue,
        legacyTask,
        filed,
        stray,
        idea,
        nested,
        below,
      }).map(([name, id]) => [name, tier(id)]),
    ),
  ).toEqual({
    area: "owner",
    issue: "owner",
    task: "agent",
    mine: "owner",
    unnamed: "agent",
    forged: "agent",
    legacyIssue: "owner",
    legacyTask: "agent",
    filed: "owner",
    stray: "owner",
    idea: "owner",
    nested: "agent",
    below: "owner",
  });
  // Cached per project, and across a reload of the same history.
  const set = agentTasks(b.p);
  expect(agentTasks(b.p)).toBe(set);
  expect(agentTasks(project.parse(JSON.parse(JSON.stringify(b.p))))).toBe(set);
  expect(facts(b.p).agent).toBe(set);
  // Moving an agent task straight under an area makes it the owner's, with the owner's
  // step under it; the agent's own step under it is still the agent's.
  b.edit(task, { parent: area });
  expect([task, nested, below].map(tier)).toEqual(["owner", "agent", "owner"]);
  expect(agentTasks(b.p)).not.toBe(set);
});

test("an owner item rolls up its agent tasks at any depth (B59)", () => {
  const b = new Build("Synth");
  const issue = b.add({ title: "Tune resonance" });
  const gate = b.add({ title: "Order parts" });
  b.add({ kind: "Subtask", title: "Sketch", parent: issue, stage: "Done" }, asBuilder);
  const doing = b.add({ kind: "Subtask", title: "Measure", parent: issue }, asBuilder);
  const review = b.add({ kind: "Subtask", title: "Check", parent: issue }, asBuilder);
  b.add({ kind: "Subtask", title: "Probe", parent: issue, dependencies: [gate] }, asBuilder);
  b.add({ kind: "Subtask", title: "Log", parent: doing }, asBuilder);
  // An agent task under the owner's own subtask still counts for the issue.
  const mine = b.add({ kind: "Subtask", title: "Wire", parent: issue });
  b.add({ kind: "Subtask", title: "Solder", parent: mine }, asBuilder);
  b.run({ type: "claim", id: doing, worker: agent("Builder") }, builder);
  b.run({ type: "claim", id: review, worker: agent("Builder") }, builder);
  // A task left in Review, as through the desktop or before agents closed their own tasks.
  b.edit(review, { stage: "Review" }, builder);
  expect(rollupOf(b.p, b.item(issue))).toEqual({
    done: 1,
    inWork: 2,
    blocked: 1,
    toDo: 2,
    total: 6,
  });
  expect(tasksOf(b.p, b.item(issue)).map((t) => t.title)).not.toContain("Wire");
  expect(rollupOf(b.p, b.item(mine))).toEqual({
    done: 0,
    inWork: 0,
    blocked: 0,
    toDo: 1,
    total: 1,
  });
  expect(rollupOf(b.p, b.item(gate)).total).toBe(0);
});

/**
 * Synth: the owner's issue Tune resonance, which Builder claimed and split into
 * tasks (one in work, one done, one in Review, one handed to a person and one
 * to do), the owner's own subtask, and a second issue that waits on a task.
 */
function synth() {
  const b = new Build("Synth");
  const area = b.add({ kind: "Epic", title: "Sound" }, { min: -60 });
  const tune = b.add({ title: "Tune resonance", parent: area }, { min: -60 });
  b.run({ type: "claim", id: tune, worker: agent("Builder") }, { ...builder, min: -29 });
  const task = (title: string, min: number, stage = "To do") =>
    b.add({ kind: "Subtask", title, parent: tune, stage }, { ...asBuilder, min });
  const measure = task("Measure", -28);
  const sketch = task("Sketch", -27, "Done");
  const check = task("Check", -26);
  const solder = task("Solder", -25);
  const probe = task("Probe", -24);
  const log = b.add({ kind: "Subtask", title: "Log readings", parent: tune }, { min: -23 });
  const knobs = b.add({ title: "Pick knobs", parent: area, dependencies: [measure] }, { min: -23 });
  const docs = b.add({ title: "Write docs", lane: "Next" }, { min: -23 });
  b.run({ type: "claim", id: measure, worker: agent("Builder") }, { ...builder, min: -20 });
  b.run({ type: "claim", id: check, worker: agent("Builder") }, { ...builder, min: -12 });
  // A task left in Review, as through the desktop or before agents closed their own tasks.
  b.edit(check, { stage: "Review" }, { ...builder, min: -11 });
  b.run({ type: "claim", id: solder, worker: agent("Builder") }, { ...builder, min: -10 });
  b.run(
    { type: "handoff", id: solder, worker: person("Sam"), note: "Needs an iron" },
    { ...builder, min: -9 },
  );
  b.run({ type: "progress", id: tune, note: "Split into tasks" }, { ...builder, min: -2 });
  b.run({ type: "progress", id: measure, note: "Halfway" }, { ...builder, min: -1 });
  return { b, ids: { area, tune, measure, sketch, check, solder, probe, log, knobs, docs } };
}

test("the owner's views count and list the owner's work and roll agent tasks up (B59)", () => {
  const { b, ids } = synth();
  const { p } = b;
  const tasks = [ids.measure, ids.sketch, ids.check, ids.solder, ids.probe];
  const f = facts(p);
  expect([...f.agent].sort()).toEqual([...tasks].sort());
  const title = (i: { title: string }) => i.title;

  // The project page: what is in no requirement yet, by epic, and what comes next.
  const data = focus(p, rank);
  expect(requirementRows(p, data.areas).map((r) => [r.title, r.loose])).toEqual([
    ["Sound", 2],
    ["No epic", 1],
  ]);
  expect(data.nextUp.map(title)).toEqual(["Log readings", "Pick knobs", "Write docs"]);
  // An agent task is never top-level work, even where its parent is not counted work.
  for (const id of tasks) expect(isTop(b.item(id), f.items, f.agent)).toBe(false);
  expect(isTop({ ...b.item(ids.measure), parent: ids.area }, f.items, f.agent)).toBe(false);

  // Dispatch: only the owner's work, and not what waits on a task.
  expect(readyToDispatch([p], rank, ms(0)).map((r) => r.item.title)).toEqual([
    "Log readings",
    "Write docs",
  ]);

  // Needs you: the task in Review waits on nobody; the task handed to a person still asks.
  const owner = ownerRows([p], at(0));
  expect(owner.map((r) => [r.kind, r.item?.title])).toEqual([["handoff", "Solder"]]);
  const needs = needsYou({ projects: [p], now: ms(0) });
  expect(needs.map((r) => [r.kind, r.title])).toEqual([["handoff", "Solder"]]);

  expect(needsByProject(needs)).toEqual(new Map([[p.id, 1]]));

  // At work: one row for the issue, never one for a task, and nothing a task closed is to check.
  expect(moving([p], ms(0)).map((r) => [r.item.title, r.agent, r.state])).toEqual([
    ["Tune resonance", "Builder", "working"],
  ]);
  expect(closedUnchecked([p], ms(0))).toEqual([]);
  expect([...inWork(p, ms(0))]).toEqual([[ids.tune, { text: "Working", wait: false }]]);

  // The panel of the issue has its tasks, and how many of them are done.
  const { issues, steps, done } = partsOf(p, b.item(ids.tune));
  expect(issues.map(title)).toEqual(["Log readings"]);
  expect(steps.map(title).sort()).toEqual(["Check", "Measure", "Probe", "Sketch", "Solder"]);
  expect(done).toBe(1);
  expect(rollupOf(p, b.item(ids.tune))).toEqual({
    ...{ done: 1, inWork: 3, blocked: 0, toDo: 1, total: 5 },
  });

  // Issues.
  expect(openCount(p)).toBe(4);
});

test("an agent's review closes only the tasks an agent made (B59)", () => {
  const { b, ids } = synth();
  // The owner adds a step under Builder's task, and a step of its own under the owner's subtask.
  const under = b.add({ kind: "Subtask", title: "Under a task", parent: ids.measure });
  const graph = b.add({ kind: "Subtask", title: "Graph", parent: ids.log });
  const plot = b.add({ kind: "Subtask", title: "Plot", parent: graph }, asBuilder);
  expect([under, graph, plot].map((id) => isAgentTask(b.p, id))).toEqual([false, false, true]);
  const review = (id: string) => b.run({ type: "review", id, note: "Done" }, builder);
  // Builder's review of the owner's step needs a claim on it, and then waits on the owner.
  expect(() => review(under)).toThrow("expired");
  expect(b.item(under).stage).toBe("To do");
  b.run({ type: "claim", id: under, worker: agent("Builder") }, builder);
  review(under);
  expect(b.item(under).stage).toBe("Review");
  expect(ownerRows([b.p], at(0)).map((r) => [r.kind, r.item?.title])).toContainEqual([
    "verify",
    "Under a task",
  ]);
  // Its own step closes at once under the claim on the issue.
  review(plot);
  expect(b.item(plot).stage).toBe("Done");
});

test("an agent task in Review says In review, never amber (B59)", () => {
  const { b, ids } = synth();
  const f = facts(b.p);
  const check = b.item(ids.check);
  expect(check.stage).toBe("Review");
  expect(chipState(check, f.items, undefined, true)).toBe("inWork");
  expect(stageText(check, f.items, undefined, true)).toBe("In review");
  // The owner's own work in Review still waits on the owner.
  expect(chipState(check, f.items)).toBe("waiting");
  expect(stageText(check, f.items)).toBe("Waiting for you");
  // A blocked task says so, and a task in work or done says what any work says.
  const waits = { ...check, dependencies: [ids.knobs] };
  expect(stageText(waits, f.items, undefined, true)).toBe("Blocked");
  expect(stageText(b.item(ids.measure), f.items, undefined, true)).toBe("In progress");
  expect(stageText(b.item(ids.sketch), f.items, undefined, true)).toBe("Done");
});

test("an agent task in an agent's review stays hidden until Show agent subtasks is on (B58, B59)", () => {
  const { b, ids } = synth();
  // Builder hands its task in Review to Coordinator, another agent, to review.
  b.edit(ids.check, { reviewer: agent("Coordinator") }, { ...builder, min: -1 });
  const { p } = b;
  const f = facts(p);
  const check = b.item(ids.check);
  expect(check.stage).toBe("Review");
  // Hidden: Needs you and In work list only the owner's work, which waits on nobody.
  const needs = needsYou({ projects: [p], now: ms(0) });
  expect(needs.map((r) => [r.kind, r.title])).toEqual([["handoff", "Solder"]]);
  expect(moving([p], ms(0)).map((r) => [r.item.title, r.state, r.text])).toEqual([
    ["Tune resonance", "working", undefined],
  ]);
  expect([...inWork(p, ms(0))]).toEqual([[ids.tune, { text: "Working", wait: false }]]);
  // On Agents too, where only the owner's work has a row of its own.
  const row = crewRow([p], "Builder", ms(0));
  expect([worksOf(row?.works), row?.state]).toEqual([["Tune resonance"], "working"]);
  // Shown: the task says who reviews it, in plain text, and waits on nobody.
  expect(partsOf(p, b.item(ids.tune)).steps.map((t) => t.title)).toContain("Check");
  expect(chipState(check, f.items, undefined, true)).toBe("inWork");
  expect(stageText(check, f.items, undefined, true)).toBe("In review by Coordinator");
  const [works] = row?.works ?? [];
  expect(works && tasksOf(p, works.item).map((t) => t.title)).toContain("Check");
});

test("an agent task in an agent's review never reads as a lapsed claim (B58, B59)", () => {
  const b = new Build("Synth");
  const issue = b.add({ title: "Tune resonance" }, { min: -60 });
  b.run({ type: "claim", id: issue, worker: agent("Builder") }, { ...builder, min: -60 });
  const task = b.add(
    { kind: "Subtask", title: "Check", parent: issue },
    { ...asBuilder, min: -50 },
  );
  b.run({ type: "claim", id: task, worker: agent("Builder") }, { ...builder, min: -40 });
  b.edit(task, { stage: "Review", reviewer: agent("Coordinator") }, { ...builder, min: -30 });
  // The owner takes the issue back, so only the task is an agent's.
  b.edit(issue, { worker: person("Sam") }, { min: -20 });
  const { p } = b;
  // Before and long after the task's lease ends, it is neither working nor lapsed.
  for (const now of [0, 600]) {
    expect(moving([p], ms(now))).toEqual([]);
    expect([...inWork(p, ms(now))]).toEqual([[issue, { text: "In progress", wait: false }]]);
  }
  // With Show agent subtasks on, it says who reviews it.
  expect(stageText(b.item(task), facts(p).items, undefined, true)).toBe("In review by Coordinator");
});

test("a session or claim on an agent task shows on the owner's work (B59)", () => {
  const { b, ids } = synth();
  const { p } = b;
  const f = facts(p);
  // A session linked to a task names the issue in Needs you and In work.
  const session = {
    session: {
      id: "s-tuner",
      source: "lookout",
      name: "Tuner",
      cwd: null,
      status: "needs-you" as never,
      waitingText: "Allow this command?",
      startedAt: ms(-5),
      statusSince: ms(-5),
      stale: false,
    },
    link: { projectId: p.id, itemId: ids.probe, by: "manual" as const },
    presence: { text: "Needs you", needsYou: true },
    harness: "Claude Code",
    quietMs: null,
  };
  const needs = needsYou({ projects: [p], now: ms(0), sessions: [session] });
  expect(needs.find((r) => r.kind === "session")).toMatchObject({ key: "SY-2", itemId: ids.tune });
  const hold = { id: "h1", name: "Tuner", itemId: ids.probe, needsYou: true, text: "Needs you" };
  expect([...inWork(p, ms(0), [hold])].map(([id, { wait }]) => [id, wait])).toEqual([
    [ids.tune, true],
  ]);
  // An agent's task in Review waits on nobody, so the issue it counts under is not amber.
  expect(moving([p], ms(0)).map((r) => [r.item.title, r.state])).toEqual([
    ["Tune resonance", "working"],
  ]);
  // When the owner closes the issue, live work on its tasks still shows on it, never alone.
  b.run({ type: "release", id: ids.tune }, { ...builder, min: 1 });
  b.edit(ids.tune, { stage: "Done" }, { min: 1 });
  const closed = facts(b.p);
  expect(closed).not.toBe(f);
  expect(shownUnder(b.item(ids.measure), closed.items, closed.agent).id).toBe(ids.tune);
  expect(moving([b.p], ms(2)).map((r) => [r.item.title, r.state])).toEqual([
    ["Tune resonance", "working"],
  ]);
});

test("a dependency on a hidden agent task still blocks and names the task's key (B59)", () => {
  const { b, ids } = synth();
  const f = facts(b.p);
  const knobs = b.item(ids.knobs);
  expect(blockedBy(knobs, f.items)).toEqual([ids.measure]);
  expect(blockedBy(knobs, f.items).map((id) => f.keys.get(id))).toEqual(["SY-3"]);
  expect(chipState(knobs, f.items)).toBe("blocked");
  expect(stageText(knobs, f.items)).toBe("Blocked");
  expect(readyToDispatch([b.p], rank, ms(0)).map((r) => r.item.id)).not.toContain(ids.knobs);
  // Once the agent closes the task, the owner's work is free to start.
  b.run({ type: "review", id: ids.measure, note: "Measured" }, { ...builder, min: 1 });
  expect(b.item(ids.measure).stage).toBe("Done");
  expect(readyToDispatch([b.p], rank, ms(2)).map((r) => r.item.id)).toContain(ids.knobs);
  expect(chipState(b.item(ids.knobs), facts(b.p).items)).toBe("todo");
});

test("Agents rolls an agent's own tasks up to the owner's work above them (B59)", () => {
  const { b, ids } = synth();
  const row = crewRow([b.p], "Builder", ms(0));
  // The issue is held once, and the task in Review waits on nobody.
  expect(row?.works.map(({ item }) => item.id)).toEqual([ids.tune]);
  expect(row?.lapsed).toEqual([]);
  expect(row?.state).toBe("working");
  // Its reports have what it said on its tasks and to whom it handed one, not each it took.
  const said = reportsOn(b.p, b.item(ids.tune), { name: "Builder" }).map(asRead);
  expect(said).toEqual([
    "“Halfway”",
    "“Split into tasks”",
    "Handed one of its subtasks to Sam: “Needs an iron”",
    "Started on it",
  ]);
  // A lapsed claim on a task shows the issue as one that stopped, once.
  const later = crewRow([b.p], "Builder", ms(120));
  expect(new Set(later?.lapsed.map(({ item }) => item.id))).toEqual(new Set([ids.tune]));
  expect(later?.state).toBe("silent");
});

test("palette title search finds agent tasks only when shown, and a key always (B59)", () => {
  const { b } = synth();
  const titles = (hits: ReturnType<typeof paletteSearch>) =>
    hits.map((h) => (h.kind === "item" ? h.item.title : h.project.title));
  expect(titles(paletteSearch([b.p], "measure"))).toEqual([]);
  expect(titles(paletteSearch([b.p], "measure", 8, { agentWork: true }))).toEqual(["Measure"]);
  expect(titles(paletteSearch([b.p], "sy-3"))).toEqual(["Measure"]);
  expect(titles(paletteSearch([b.p], "readings"))).toEqual(["Log readings"]);
});

test("context pages list the owner's work with agent tasks as a count (B59)", () => {
  const { b } = synth();
  const pages = contextPages([b.p], { now: at(0) });
  const now = pages.get("NOW.md") ?? "";
  expect(now).toMatch(
    /## In work\n\n- \*\*SY-2\*\* Tune resonance · Synth · held by agent Builder · 1 of 5 agent subtasks done\n\n/,
  );
  expect(now).toContain("Handoff: **SY-6** Solder");
  const page = pages.get("projects/SY/context.md") ?? "";
  for (const task of ["Measure", "Sketch", "Check", "Probe"]) expect(page).not.toContain(task);
  expect(page).toContain("## Review\n\n_Nothing here._");
  expect(page).toMatch(
    /## To do\n\n- \*\*SY-1\*\* Sound\n- \*\*SY-8\*\* Log readings\n- \*\*SY-9\*\* Pick knobs\n/,
  );
  expect(page).toMatch(/## Recent handoffs\n\n- .* \*\*SY-6\*\* Solder → Sam: Needs an iron/);
});

test("views mark agent tasks, word roll-ups and list the owner's own subtasks (B59)", () => {
  const { b, ids } = synth();
  const tune = b.item(ids.tune);
  // The owner's own subtask is among the issues; agent tasks stand apart from them.
  const issuesOf = (item: Item) => partsOf(b.p, item).issues.map((i) => i.title);
  expect(issuesOf(tune)).toEqual(["Log readings"]);
  const nested = b.add({ kind: "Subtask", title: "Graph", parent: ids.log });
  b.add({ kind: "Subtask", title: "Plot", parent: nested }, asBuilder);
  // The owner's step under an agent task is still the owner's, and shows as one there.
  b.add({ kind: "Subtask", title: "Under a task", parent: ids.measure });
  expect(issuesOf(b.item(ids.measure))).toEqual(["Under a task"]);
  expect(issuesOf(b.item(ids.log))).toEqual(["Graph"]);
  expect(agentMark(b.p, b.item(ids.measure))).toBe("Subtask by Builder");
  expect(agentMark(b.p, b.item(ids.log))).toBeNull();
  expect(agentMark(b.p, b.item(ids.tune))).toBeNull();
  // The mark names the agent Hub recorded, not the creator a task names for itself.
  const forged = b.add(
    { kind: "Subtask", title: "Forged", parent: ids.tune },
    { ...builder, creator: agent("Owner's helper") },
  );
  expect(agentMark(b.p, b.item(forged))).toBe("Subtask by Builder");
  expect(rollupWords(rollupOf(b.p, b.item(ids.tune)))).toBe("Agent subtasks: 1 of 7 done");
  expect(rollupWords({ done: 2, inWork: 1, blocked: 1, toDo: 1, total: 5 })).toBe(
    "Agent subtasks: 2 of 5 done, 1 blocked",
  );
  expect(rollupWords(rollupOf(b.p, b.item(ids.docs)))).toBeNull();
});

test("what is kept for a project beyond its object goes when a program lets go of it", () => {
  const { p } = new Build("Shed");
  const { p: other } = new Build("Barn");
  let times = 0;
  const counts = perProject(({ history }) => {
    times++;
    return [...history];
  });
  const first = counts(p);
  counts(other);
  // A reload gives the project a new object, and nothing is worked out again.
  expect(counts({ ...p })).toBe(first);
  expect(times).toBe(2);
  forgetProject(p.id);
  const again = counts({ ...p });
  expect(again).not.toBe(first);
  expect(again).toEqual(first);
  counts({ ...other });
  expect(times).toBe(3);
});
