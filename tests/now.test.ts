import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { DroppedNote } from "../packages/contracts/context";
import type { PendingRequest } from "../packages/contracts/inbox";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { ownerRows } from "../packages/core/attention";
import { agentReviews, checkText, sentBy } from "../packages/core/checks";
import { contextPages } from "../packages/core/context";
import { controlRoom, fieldsOf } from "../packages/core/control";
import {
  awaitingDecision,
  focus,
  holdText,
  inAgentReview,
  nextHold,
  onHold,
  waiting,
} from "../packages/core/focus";
import type { SessionRow } from "../packages/core/harness";
import {
  agentCounts,
  agentsWorking,
  inFilter,
  landed,
  moving,
  needFilterCounts,
  needsYou,
  projectLines,
  summary,
  workState,
} from "../packages/core/now";
import { areaRows, chipState, inWork, madeBy, stageText } from "../packages/core/project";
import { requests } from "../packages/core/requests";
import { facts, isTop, shownUnder, tasksOf } from "../packages/core/rollup";
import { portfolioRow } from "../packages/core/table";
import { applyWork, workspace } from "../packages/core/work";
import { noDefault } from "./fixtures/levels";

/* Synthetic projects, requests and sessions only (B58). */
const base = new Date(2026, 2, 14, 12).getTime();
const at = (minutes: number) => new Date(base + minutes * 60_000);
const ms = (minutes: number) => at(minutes).getTime();
const rank = (id: string) => ["High", "Normal", "Low"].indexOf(id);
const agent = (name: string) => ({ kind: "Agent" as const, name });
const person = (name: string) => ({ kind: "Human" as const, name });

type Run = { min?: number; client?: string; by?: string; id?: string };
/** A synthetic project that records work through the ordinary command path. */
class Build {
  p: Project;
  constructor(title: string, over: Record<string, unknown> = {}) {
    const fields = { title, status: "Active", key: title.slice(0, 2).toUpperCase(), ...over };
    this.p = project.parse({
      ...fields,
      id: crypto.randomUUID(),
      revision: 1,
      history: [
        { before: null, after: fields, revision: 1, actor: "Owner", at: at(-600).toISOString() },
      ],
    });
  }
  run(action: WorkInput, { min = 0, client = "owner", by, id }: Run = {}) {
    const cmd = workCommand.parse({
      projectId: this.p.id,
      requestId: id ?? crypto.randomUUID(),
      expectedRevision: this.p.revision,
      action,
    });
    this.p = applyWork(this.p, cmd, client, at(min), by, noDefault);
    return this;
  }
  /** Create an issue and return its ID. */
  add(fields: Record<string, unknown>, opts: Run = {}) {
    const id = crypto.randomUUID();
    this.run({ type: "create", fields: { kind: "Issue", ...fields } } as WorkInput, {
      ...opts,
      id,
    });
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

function pending(message: string, minutes: number, projectId: string | null): PendingRequest {
  return {
    id: crypto.randomUUID(),
    agent: "Builder",
    action: "launch · run",
    message,
    detail: "",
    projectId,
    project: null,
    created: ms(minutes),
    expires: ms(minutes + 10),
    confirming: false,
  };
}
function session(name: string, status: string, minutes: number, projectId?: string): SessionRow {
  const needsYou = status === "needs-you";
  return {
    session: {
      id: `s-${name}`,
      source: "lookout",
      name,
      cwd: null,
      status: status as never,
      ...(needsYou ? { waitingText: "Allow this command?\nmore" } : {}),
      startedAt: ms(minutes),
      statusSince: ms(minutes),
      stale: false,
    },
    ...(projectId ? { link: { projectId, by: "folder" as const } } : {}),
    presence: { text: needsYou ? "Needs you" : "Working", needsYou },
    harness: "Claude Code",
    quietMs: null,
  };
}
const note = (projectId: string, minutes: number): DroppedNote => ({
  id: "a".repeat(32),
  projectId,
  project: "Lamp",
  file: "note.md",
  text: "Left a note\nsecond",
  size: 18,
  receivedAt: ms(minutes),
});

test("needs you lists every kind in its order, oldest first, and widens Review to no reviewer (B58)", () => {
  const synth = new Build("Synth");
  const human = synth.add({ title: "Named review" }, { min: -50 });
  const bare = synth.add({ title: "Agent review" }, { min: -49 });
  const byAgent = synth.add({ title: "Agent reviewer" }, { min: -48 });
  const builder = { client: "g1/s1", by: "Builder" };
  const checks = new Map<string, string>();
  // One review names a person and one names nobody: both wait on you. One names an agent
  // to review it, so it waits on nobody and stays out.
  for (const [id, min, reviewer] of [
    [bare, -40, null],
    [human, -30, person("Alex")],
    [byAgent, -20, agent("Checker")],
  ] as const) {
    synth.run({ type: "claim", id, worker: agent("Builder") }, { ...builder, min });
    if (reviewer) synth.edit(id, { reviewer }, { ...builder, min });
    const check = crypto.randomUUID();
    checks.set(id, check);
    synth.run(
      { type: "review", id, note: `Ready ${min}\nmore` },
      { ...builder, min: min + 1, id: check },
    );
  }
  // An agent's report waits in triage with who made it.
  synth.run(
    {
      type: "create",
      fields: { kind: "Issue", title: "Try a ladder filter", description: "Warmer sound\nlater" },
      creator: agent("Planner"),
      suggest: true,
      origin: "report",
    },
    { min: -15, client: "g2", by: "Planner" },
  );
  const lamp = new Build("Lamp", { status: "Paused", revisitDate: "2026-03-14" });
  const wire = lamp.add({ title: "Wire" }, { min: -90 });
  lamp.run({ type: "claim", id: wire, worker: agent("Planner") }, { min: -80, client: "g2" });
  lamp.run(
    { type: "handoff", id: wire, worker: person("Mika"), note: "Needs a soldering iron" },
    { min: -55, client: "g2" },
  );
  const dropped = note(lamp.p.id, -60);
  const projects = [synth.p, lamp.p];
  const rows = needsYou({
    projects,
    now: ms(0),
    pending: [pending("Run later?", -2, null), pending("Run first?", -5, synth.p.id)],
    drops: [dropped],
    sessions: [session("busy", "working", -9), session("asking", "needs-you", -7, lamp.p.id)],
  });
  expect(rows.map((r) => [r.kind, r.title, r.key, r.project, r.who, r.line])).toEqual([
    ["approve", "Run first?", undefined, "Synth", "Builder", "launch · run"],
    ["approve", "Run later?", undefined, null, "Builder", "launch · run"],
    ["session", "asking", undefined, "Lamp", "Claude Code", "Allow this command?"],
    ["verify", "Agent review", "SY-2", "Synth", "Builder", "Ready -40"],
    ["verify", "Named review", "SY-1", "Synth", "Builder", "Ready -30"],
    // A note waits for the owner to say what becomes of it, as a report does (B64).
    ["note", "note.md", undefined, "Lamp", "Author unverified", "Left a note"],
    ["triage", "Try a ladder filter", "SY-4", "Synth", "Planner", "Warmer sound"],
    ["handoff", "Wire", "LA-1", "Lamp", "Planner", "Needs a soldering iron"],
    ["revisit", "Lamp", undefined, "Lamp", null, "Due today"],
  ]);
  expect(synth.item(bare).reviewer).toBeNull();
  expect(rows.find((r) => r.kind === "revisit")).toMatchObject({ date: "2026-03-14", since: null });
  expect(rows[0]?.since).toBe(ms(-5));
  // Row IDs match the request page's, so a row can open there selected.
  expect(rows.find((r) => r.kind === "note")?.id).toBe(`drop:${dropped.id}`);
  expect(rows.find((r) => r.title === "Named review")).toMatchObject({
    id: `${synth.p.id}:${checks.get(human)}`,
    itemId: human,
  });
  // Without the bridge, the catalog alone still gives checks, triage, handoffs and revisits.
  const plain = needsYou({ projects, now: ms(0) });
  expect(plain.map((r) => r.kind)).toEqual(["verify", "verify", "triage", "handoff", "revisit"]);
  // Rows the request page already has are used as they are.
  expect(needsYou({ projects, now: ms(0), owner: ownerRows([lamp.p], at(0)) })).toHaveLength(3);
});

test("filters count each kind, and Approve and Session need the desktop (B58)", () => {
  const synth = new Build("Synth");
  synth.add({ title: "Check", stage: "Review" });
  const projects = [synth.p];
  const rows = needsYou({
    projects,
    now: ms(0),
    pending: [pending("Allow?", -1, synth.p.id)],
    drops: [note(synth.p.id, -3)],
    sessions: [session("asking", "needs-you", -4)],
  });
  const all = needFilterCounts(rows, { approvals: true, sessions: true });
  expect(all.map((f) => [f.label, f.count])).toEqual([
    ["All", 4],
    ["Decide", 0],
    ["Verify", 0],
    ["Approve", 1],
    ["Review", 1],
    ["Triage", 1],
    ["Handoff", 0],
    ["Revisit", 0],
    ["Session", 1],
  ]);
  const demo = needFilterCounts(needsYou({ projects, now: ms(0) }), {
    approvals: false,
    sessions: false,
  });
  expect(demo.map((f) => [f.label, f.count])).toEqual([
    ["All", 1],
    ["Decide", 0],
    ["Verify", 0],
    ["Review", 1],
    ["Triage", 0],
    ["Handoff", 0],
    ["Revisit", 0],
  ]);
  expect(rows.filter((r) => inFilter(r, "triage")).map((r) => r.kind)).toEqual(["note"]);
});

test("work states: waiting, working until 10 quiet minutes, lapsed and a person's (B58)", () => {
  const b = new Build("Synth");
  const id = b.add({ title: "Filter" });
  const opts = { client: "g1/s1", by: "Builder" };
  b.run({ type: "claim", id, worker: agent("Builder") }, { ...opts, min: 0 });
  b.run({ type: "progress", id, note: "Halfway" }, { ...opts, min: 5 });
  // An owner comment is not the agent being heard from.
  b.run({ type: "comment", id, note: "Looks good" }, { min: 12 });
  const item = b.item(id);
  const heard = facts(b.p).heard.get(id);
  expect(heard).toEqual({ at: at(5).toISOString(), agent: "Builder", session: "s1" });
  expect(workState(item, heard, ms(14) + 59_999)).toBe("working");
  expect(workState(item, heard, ms(15))).toBe("quiet");
  // The progress renewed the lease to 35 minutes; at 35 the claim has lapsed.
  expect(workState(item, heard, ms(34))).toBe("quiet");
  expect(workState(item, heard, ms(35))).toBe("lapsed");
  b.run({ type: "review", id, note: "Ready" }, { ...opts, min: 20 });
  expect(workState(b.item(id), facts(b.p).heard.get(id), ms(90))).toBe("waiting");
  const mine = b.add({ title: "Solder", stage: "Doing", worker: person("Owner") });
  expect(workState(b.item(mine), undefined, ms(0))).toBe("person");
  const todo = b.add({ title: "Later" });
  expect(workState(b.item(todo), undefined, ms(0))).toBeNull();
});

test("moving rolls agent tasks up into top-level work, waiting first, with agent and session (B58, B59)", () => {
  const b = new Build("Synth");
  const builder = { client: "g1/s1", by: "Builder" };
  const writer = { client: "g2/s2", by: "Writer" };
  const epic = b.add({ kind: "Epic", title: "Filter" });
  const issue = b.add({ title: "Tune resonance", parent: epic });
  // The agent's own tasks roll up; the owner's subtask is the owner's work, not a task.
  const task = b.add({ kind: "Subtask", title: "Measure", parent: issue }, builder);
  b.add({ kind: "Subtask", title: "Sketch", parent: issue, stage: "Done" }, builder);
  b.add({ kind: "Subtask", title: "Order parts", parent: issue });
  const solo = b.add({ title: "Write docs" });
  const quiet = b.add({ title: "Pick knobs" });
  // The agent holds the task, not the issue: the issue is what moves.
  b.run({ type: "claim", id: task, worker: agent("Builder") }, { ...builder, min: 0 });
  b.run({ type: "claim", id: solo, worker: agent("Writer") }, { ...writer, min: 1 });
  b.run({ type: "review", id: solo, note: "Ready" }, { ...writer, min: 2 });
  b.run({ type: "claim", id: quiet, worker: agent("Builder") }, { ...builder, min: -20 });
  const f = facts(b.p);
  // Cached per project object.
  expect(facts(b.p)).toBe(f);
  expect(isTop(b.item(issue), f.items)).toBe(true);
  expect(isTop(b.item(task), f.items)).toBe(false);
  expect(isTop(b.item(epic), f.items)).toBe(false);
  expect(
    tasksOf(b.p, b.item(issue))
      .map((t) => t.title)
      .sort(),
  ).toEqual(["Measure", "Sketch"]);
  const rows = moving([b.p], ms(5));
  const none = { done: 0, inWork: 0, blocked: 0, toDo: 0, total: 0 };
  expect(rows.map((r) => [r.key, r.item.title, r.agent, r.session, r.state, r.tasks])).toEqual([
    ["SY-6", "Write docs", "Writer", "s2", "waiting", none],
    [
      "SY-2",
      "Tune resonance",
      "Builder",
      "s1",
      "working",
      { done: 1, inWork: 1, blocked: 0, toDo: 0, total: 2 },
    ],
    ["SY-7", "Pick knobs", "Builder", "s1", "quiet", none],
  ]);
  expect(rows[1]?.heard).toBe(at(0).toISOString());
  expect(agentCounts(rows)).toEqual({
    working: 1,
    waiting: 1,
    quiet: 1,
    lapsed: 0,
    returned: 0,
    review: 0,
    held: 0,
  });
  // An hour later both claims have lapsed; the review still waits.
  const later = moving([b.p], ms(60));
  expect(later.map((r) => r.state)).toEqual(["waiting", "lapsed", "lapsed"]);
  expect(later[1]?.session).toBe("s1");
  expect(agentCounts(later).lapsed).toBe(2);
});

test("agents working counts distinct names across rows, sessions and running requests (B58)", () => {
  const b = new Build("Synth");
  const id = b.add({ title: "Filter" });
  b.run({ type: "claim", id, worker: agent("Builder") }, { client: "g1", by: "Builder" });
  const rows = moving([b.p], ms(1));
  expect(agentsWorking(rows)).toBe(1);
  expect(
    agentsWorking(
      rows,
      [
        session("Builder", "working", -1),
        session("Helper", "working", -1),
        session("Idle", "idle", -1),
      ],
      [
        { name: "Builder", status: "Running" },
        { name: "Tester", status: "Running" },
        { name: "Old", status: "Completed" },
      ],
    ),
  ).toBe(3);
  expect(agentsWorking([])).toBe(0);
});

test("landed lists top-level work closed this week, by you or an agent, then and N more (B58)", () => {
  const b = new Build("Synth");
  const ids = Array.from({ length: 10 }, (_, i) =>
    b.add({ title: `Issue ${i}` }, { min: -12_000 }),
  );
  // An agent can't close the owner's work before anybody has worked on it (B60).
  b.run(
    { type: "claim", id: ids[0] as string, worker: agent("Builder") },
    { client: "g1", by: "Builder", min: -90 },
  );
  b.run({ type: "release", id: ids[0] as string }, { client: "g1", by: "Builder", min: -80 });
  // Nine closed this week, the newest by an agent with a session; one closed eight days ago.
  ids.slice(0, 9).forEach((id, i) => {
    const opts = i === 0 ? { by: "Closer", client: "g/abcdef123" } : {};
    b.edit(id, { stage: "Done" }, { ...opts, min: -60 * (i + 1) });
  });
  b.edit(ids[9] as string, { stage: "Done" }, { min: -8 * 24 * 60 });
  // A subtask is not top-level work, and work reopened since is not landed.
  const sub = b.add({ kind: "Subtask", title: "Step", parent: ids[0], stage: "Done" }, { min: -5 });
  b.edit(ids[8] as string, { stage: "Doing" }, { min: -1 });
  const result = landed([b.p], ms(0));
  expect(result.total).toBe(8);
  // Each project caches its closures newest first, so Landed stops at the window's edge.
  const landings = facts(b.p).landings.map((l) => l.at);
  expect(landings).toEqual([...landings].sort((x, y) => y - x));
  expect(landings).toHaveLength(9);
  expect(result.more).toBe(0);
  expect(result.rows[0]).toMatchObject({ key: "SY-1", by: "Closer (agent, abcdef12)" });
  expect(result.rows.slice(1).every((r) => r.by === "you")).toBe(true);
  expect(result.rows.map((r) => r.item?.id)).not.toContain(sub);
  const short = landed([b.p], ms(0), 3);
  expect(short.rows.map((r) => r.key)).toEqual(["SY-1", "SY-2", "SY-3"]);
  expect(short.more).toBe(5);
  // Seven days back is the edge of the window.
  expect(landed([b.p], ms(7 * 24 * 60 - 60)).rows.map((r) => r.key)).toEqual(["SY-1"]);
});

test("project lines give progress, needs, agents and the next item or revisit (B58)", () => {
  const active = new Build("Active synth", { nextAction: "Buy knobs" });
  const next = active.add({ title: "Wire jack", lane: "Next" });
  active.add({ title: "Sketch", stage: "Done" });
  active.add({ title: "Someday", lane: "Later" });
  active.add({ title: "Check", stage: "Review" });
  const held = active.add({ title: "Refactor" });
  active.run(
    { type: "claim", id: held, worker: agent("Builder") },
    { client: "g1", by: "Builder" },
  );
  const projects = [
    new Build("Blank").p,
    new Build("Old shelf", { status: "Completed" }).p,
    new Build("Text only", { nextAction: "Call the shop" }).p,
    new Build("Resume desk", { status: "Paused", resumeConditions: "When the wood dries\nthen" }).p,
    new Build("Later lamp", { status: "Paused", revisitDate: "2026-04-01" }).p,
    new Build("Due lamp", { status: "Paused", revisitDate: "2026-03-14" }).p,
    active.p,
  ];
  // Planned work does not hide a paused project's revisit date.
  const shelved = new Build("Shelved synth", { status: "Paused", revisitDate: "2026-05-01" });
  shelved.add({ title: "Rewire", lane: "Next" });
  const paused = new Build("Paused amp", { status: "Paused" });
  const rewire = paused.add({ title: "Rewire", lane: "Next" });
  projects.push(shelved.p, paused.p);
  const lines = projectLines(projects, {
    now: at(0),
    rank,
    completed: (s) => s === "Completed",
    needs: needsYou({ projects, now: ms(0) }),
    moving: moving(projects, ms(1)),
  });
  expect(
    lines.map((l) => [l.project.title, l.completed, `${l.done}/${l.total}`, l.needs, l.next]),
  ).toEqual([
    [
      "Active synth",
      false,
      "1/5",
      1,
      { kind: "item", text: "Wire jack", key: "AC-1", itemId: next },
    ],
    ["Due lamp", false, "0/0", 1, { kind: "revisit", date: "2026-03-14", due: true }],
    ["Blank", false, "0/0", 0, { kind: "none" }],
    ["Later lamp", false, "0/0", 0, { kind: "revisit", date: "2026-04-01", due: false }],
    ["Old shelf", true, "0/0", 0, { kind: "none" }],
    ["Paused amp", false, "0/1", 0, { kind: "item", text: "Rewire", key: "PA-1", itemId: rewire }],
    ["Resume desk", false, "0/0", 0, { kind: "resume", text: "When the wood dries" }],
    ["Shelved synth", false, "0/1", 0, { kind: "revisit", date: "2026-05-01", due: false }],
    ["Text only", false, "0/0", 0, { kind: "action", text: "Call the shop" }],
  ]);
  expect(lines[0]?.agents).toEqual({
    working: 1,
    waiting: 0,
    quiet: 0,
    lapsed: 0,
    returned: 0,
    review: 0,
    held: 0,
  });
});

test("the summary is one plain sentence (B58)", () => {
  expect(summary({ needs: 3, working: 2, lapsed: 0, landed: 4 })).toBe(
    "3 things need you, 2 agents are working and 4 pieces of work landed this week.",
  );
  expect(summary({ needs: 1, working: 1, lapsed: 1, landed: 1 })).toBe(
    "1 thing needs you, 1 agent is working, 1 claim has lapsed and 1 piece of work landed this week.",
  );
  expect(summary({ needs: 0, working: 0, lapsed: 2, landed: 0 })).toBe(
    "Nothing needs you, no agents are working, 2 claims have lapsed and nothing landed this week.",
  );
});

test("project page: areas show open top-level work as chips, waiting first, with done counts (B58)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const todo = b.add({ title: "Pick knobs", parent: sound });
  const doing = b.add({ title: "Tune resonance", parent: sound });
  const task = b.add({ kind: "Subtask", title: "Measure", parent: doing });
  const review = b.add({ title: "Filter sweep", parent: sound });
  const named = b.add({ title: "Wire jack", parent: sound });
  const blocked = b.add({ title: "Case", parent: sound, dependencies: [todo] });
  b.add({ title: "Spare jack", parent: sound, lane: "Later" });
  const fields = { kind: "Issue" as const, title: "Old idea", parent: sound };
  b.run({ type: "create", fields, suggest: "park" });
  b.add({ title: "Shipped", parent: sound, stage: "Done" });
  const loose = b.add({ title: "Write docs" });
  b.edit(doing, { stage: "Doing" });
  b.edit(review, { stage: "Review" });
  b.edit(named, { stage: "Review", reviewer: person("Alex") });
  const data = focus(b.p, rank, at(0));
  const { items } = workspace(b.p);
  const rows = areaRows(data.areas, items);
  expect(
    rows.map((r) => [r.area.title, r.chips.map((c) => [c.item.title, c.state]), r.done]),
  ).toEqual([
    [
      "Sound",
      [
        ["Filter sweep", "waiting"],
        ["Wire jack", "waiting"],
        ["Tune resonance", "inWork"],
        ["Case", "blocked"],
        ["Pick knobs", "todo"],
        // Later is planned as well (B65).
        ["Spare jack", "todo"],
      ],
      1,
    ],
    ["Other", [["Write docs", "todo"]], 0],
  ]);
  // Tasks stay under their issue; ideas stay in Ideas, and Other shows only with work in it.
  expect(rows[0]?.chips.some((c) => c.item.id === task)).toBe(false);
  b.edit(loose, { lane: "Later" });
  expect(areaRows(focus(b.p, rank, at(0)).areas, workspace(b.p).items)).toHaveLength(2);
  b.run({ type: "triage", id: loose, outcome: "park" });
  expect(areaRows(focus(b.p, rank, at(0)).areas, workspace(b.p).items)).toHaveLength(1);
  expect(stageText(b.item(review), items)).toBe("Waiting on you");
  expect(stageText(b.item(named), items)).toBe("Waiting on Alex");
  expect(stageText(b.item(blocked), items)).toBe("Blocked");
  expect(stageText(b.item(doing), items)).toBe("In work");
  expect(stageText(b.item(loose), items)).toBe("To do");
  // Waiting outranks blocked, and Done is said as Done.
  expect(chipState({ ...b.item(blocked), stage: "Review" }, items)).toBe("waiting");
  b.edit(todo, { stage: "Done" });
  expect(stageText(b.item(todo), workspace(b.p).items)).toBe("Done");
});

test("project page: in work lists agent, session and owner work with tasks, waiting first (B58)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const tune = b.add({ title: "Tune resonance", parent: sound });
  const measure = b.add({ kind: "Subtask", title: "Measure", parent: tune });
  b.run(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Log readings", parent: tune },
      creator: agent("Builder"),
    },
    { min: -5, client: "g1/s1", by: "Builder" },
  );
  const mine = b.add({ title: "Paint case", parent: sound });
  const review = b.add({ title: "Filter sweep" });
  const linked = b.add({ title: "Wire jack" });
  const idle = b.add({ title: "Pick knobs" });
  const builder = { client: "g1/s1", by: "Builder" };
  b.run({ type: "claim", id: measure, worker: agent("Builder") }, { ...builder, min: 0 });
  b.edit(mine, { stage: "Doing", worker: person("Sam") });
  b.edit(review, { stage: "Review" });
  const data = focus(b.p, rank, at(0));
  const holds = [
    {
      id: "h1",
      name: "Sweep agent",
      itemId: linked,
      needsYou: true,
      text: "Needs you · permission",
    },
    { id: "h2", name: "Loose", needsYou: false, text: "Working" },
  ];
  const rows = inWork(b.p, data.areas, ms(2), holds);
  expect(rows.map((r) => [r.key, r.item.title, r.area, r.who, r.agent, r.text, r.wait])).toEqual([
    ["SY-7", "Wire jack", "Other", "Sweep agent", true, "Needs you · permission", true],
    ["SY-6", "Filter sweep", "Other", null, false, "Waiting on you", true],
    ["SY-2", "Tune resonance", "Sound", "Builder", true, "Working", false],
    ["SY-5", "Paint case", "Sound", "Sam", false, "In work", false],
  ]);
  const tuneRow = rows.find((r) => r.item.id === tune);
  expect(tuneRow?.session).toBe("s1");
  expect(tuneRow?.heard).toBe(at(0).toISOString());
  // Only the agent's own task is a task; the owner's subtask the agent works on is not (B59).
  expect(tuneRow?.tasks.map((t) => [t.title, madeBy(b.p, t)])).toEqual([
    ["Log readings", "Builder"],
  ]);
  expect(madeBy(b.p, b.item(measure))).toBe("you");
  expect(tuneRow?.done).toBe(0);
  expect(tuneRow?.rollup).toEqual({ done: 0, inWork: 0, blocked: 0, toDo: 1, total: 1 });
  // Work nobody has started is not in work.
  expect(rows.some((r) => r.item.id === idle)).toBe(false);
  // A session that needs you on work an agent already holds turns that row amber.
  const asking = [{ id: "h3", name: "Tuner", itemId: measure, needsYou: true, text: "Needs you" }];
  const again = inWork(b.p, data.areas, ms(2), asking);
  expect(again.find((r) => r.item.id === tune)).toMatchObject({
    text: "Needs you · Tuner",
    wait: true,
    who: "Builder",
  });
});

test("live agent work shows when its issue is closed or its parents loop (B58)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const issue = b.add({ title: "Tune resonance", parent: sound });
  const step = b.add({ kind: "Subtask", title: "Measure", parent: issue });
  const deeper = b.add({ kind: "Subtask", title: "Log", parent: step });
  const builder = { client: "g1/s1", by: "Builder" };
  b.run({ type: "claim", id: deeper, worker: agent("Builder") }, { ...builder, min: 0 });
  // The owner closes the issue while the agent still works under it.
  b.edit(issue, { stage: "Done" }, { min: 1 });
  const rows = moving([b.p], ms(2));
  // The nearest open work under the closed issue carries it. These are the owner's
  // subtasks, so there are no agent tasks to roll up (B59).
  expect(rows.map((r) => [r.key, r.item.title, r.agent, r.state, r.tasks.total])).toEqual([
    ["SY-3", "Measure", "Builder", "working", 0],
  ]);
  expect(agentsWorking(rows)).toBe(1);
  const data = focus(b.p, rank, at(2));
  expect(inWork(b.p, data.areas, ms(2)).map((r) => [r.item.title, r.text])).toEqual([
    ["Measure", "Working"],
  ]);
  // With nothing open above it, the held item itself shows.
  b.edit(step, { stage: "Done" }, { min: 3 });
  expect(moving([b.p], ms(4)).map((r) => [r.item.title, r.state])).toEqual([["Log", "working"]]);
  // A parent loop falls back to open work in the loop rather than dropping it.
  const items = new Map(facts(b.p).items);
  const a = { ...b.item(step), stage: "Doing" as const, parent: deeper };
  const c = { ...b.item(deeper), parent: step };
  items.set(a.id, a);
  items.set(c.id, c);
  expect(shownUnder(c, items).id).toBe(a.id);
  expect(shownUnder(b.item(issue), facts(b.p).items).id).toBe(issue);
});

test("a chip says what In work and Moving say of the same work (B58)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const tune = b.add({ title: "Tune resonance", parent: sound });
  const measure = b.add({ kind: "Subtask", title: "Measure", parent: tune });
  const sweep = b.add({ title: "Filter sweep", parent: sound });
  const wire = b.add({ title: "Wire jack", parent: sound });
  const knobs = b.add({ title: "Pick knobs", parent: sound, dependencies: [tune] });
  const idle = b.add({ title: "Paint case", parent: sound });
  const builder = { client: "g1/s1", by: "Builder" };
  // An agent works on a task of a To do issue; a session waits on you over another;
  // a quiet session is linked to a third; a fourth is blocked while a session holds it.
  b.run({ type: "claim", id: measure, worker: agent("Builder") }, { ...builder, min: 0 });
  const holds = [
    {
      id: "h1",
      name: "Sweep agent",
      itemId: sweep,
      needsYou: true,
      text: "Needs you · permission",
    },
    { id: "h2", name: "Wirer", itemId: wire, needsYou: false, text: "Working · 5 min" },
    { id: "h3", name: "Knobber", itemId: knobs, needsYou: false, text: "Idle · 1 h" },
  ];
  const data = focus(b.p, rank, at(1));
  const { items } = workspace(b.p);
  const rows = inWork(b.p, data.areas, ms(1), holds);
  const held = new Map(rows.map((r) => [r.item.id, { wait: r.wait, text: r.text }]));
  const [area] = areaRows(data.areas, items, held);
  expect(area?.chips.map((c) => [c.item.title, c.state, stageText(c.item, items, c.held)])).toEqual(
    [
      ["Filter sweep", "waiting", "Needs you · permission"],
      ["Tune resonance", "inWork", "Working"],
      ["Wire jack", "inWork", "Working · 5 min"],
      ["Pick knobs", "blocked", "Blocked"],
      ["Paint case", "todo", "To do"],
    ],
  );
  expect(rows.map((r) => [r.item.title, r.text, r.wait])).toEqual([
    ["Filter sweep", "Needs you · permission", true],
    ["Tune resonance", "Working", false],
    ["Wire jack", "Working · 5 min", false],
    ["Pick knobs", "Idle · 1 h", false],
  ]);
  // Without In work a chip falls back to its own stage.
  expect(chipState(b.item(tune), items)).toBe("todo");
  expect(chipState(b.item(idle), items, { wait: false, text: "Working" })).toBe("inWork");
  // Moving on Now takes the session's wait too, so Now and the project page agree.
  const now = moving([b.p], ms(1), new Map([[b.p.id, holds]]));
  expect(now.map((r) => [r.item.title, r.agent, r.state, r.text])).toEqual([
    ["Filter sweep", "Sweep agent", "waiting", "Needs you · permission"],
    ["Tune resonance", "Builder", "working", undefined],
  ]);
  expect(moving([b.p], ms(1)).map((r) => r.item.title)).toEqual(["Tune resonance"]);
  // Work in Review waits on you even while an agent works on a task under it.
  b.edit(tune, { stage: "Review" }, { min: 2 });
  expect(moving([b.p], ms(3)).map((r) => [r.item.title, r.state])).toEqual([
    ["Tune resonance", "waiting"],
  ]);
});

test("an agent's review stays out of Needs you and shows quietly in Moving and In work (B58)", () => {
  const b = new Build("Synth");
  const builder = { client: "g1/s1", by: "Builder" };
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const sweep = b.add({ title: "Filter sweep", parent: sound });
  const jack = b.add({ title: "Wire jack", parent: sound });
  const knobs = b.add({ title: "Pick knobs", parent: sound });
  const paint = b.add({ title: "Paint case" });
  // Builder sends one issue to Coordinator, an agent, and one each to nobody and to Alex.
  for (const [id, min, reviewer] of [
    [sweep, -30, agent("Coordinator")],
    [jack, -20, null],
    [knobs, -10, person("Alex")],
  ] as const) {
    b.run({ type: "claim", id, worker: agent("Builder") }, { ...builder, min });
    if (reviewer) b.edit(id, { reviewer }, { ...builder, min });
    b.run({ type: "review", id, note: `Ready ${min}` }, { ...builder, min: min + 1 });
  }
  // The owner hands a fifth to Coordinator for review with nobody as its worker.
  b.edit(paint, { stage: "Review", reviewer: agent("Coordinator") }, { min: -5 });
  const projects = [b.p];

  // Needs you, its count and the project's own count list only what waits on a person.
  const needs = needsYou({ projects, now: ms(0) });
  expect(needs.map((r) => [r.kind, r.title])).toEqual([
    ["verify", "Wire jack"],
    ["verify", "Pick knobs"],
  ]);
  const rows = moving(projects, ms(0));
  const lines = projectLines(projects, {
    now: at(0),
    rank,
    completed: () => false,
    needs,
    moving: rows,
  });
  expect(lines[0]?.needs).toBe(2);
  expect(portfolioRow(b.p, { now: at(0), rank })).toMatchObject({ waiting: 2 });

  // Moving: the agent's reviews are rows in words, never waiting, and never lapse.
  expect(rows.map((r) => [r.item.title, r.agent, r.state, r.text])).toEqual([
    ["Pick knobs", "Builder", "waiting", "Waiting on Alex"],
    ["Wire jack", "Builder", "waiting", "Waiting on you"],
    ["Paint case", "Coordinator", "review", "In review by Coordinator"],
    ["Filter sweep", "Builder", "review", "In review by Coordinator"],
  ]);
  expect(agentCounts(rows)).toEqual({
    working: 0,
    waiting: 2,
    quiet: 0,
    lapsed: 0,
    returned: 0,
    review: 2,
    held: 0,
  });
  expect(workState(b.item(sweep), undefined, ms(600))).toBe("review");
  expect(moving(projects, ms(600)).filter((r) => r.state === "review")).toHaveLength(2);

  // In work and the chips say the same, and only what waits on a person is amber.
  const data = focus(b.p, rank, at(0));
  const work = inWork(b.p, data.areas, ms(0));
  expect(work.map((r) => [r.item.title, r.who, r.text, r.wait])).toEqual([
    ["Pick knobs", "Builder", "Waiting on Alex", true],
    ["Wire jack", "Builder", "Waiting on you", true],
    ["Paint case", "Coordinator", "In review by Coordinator", false],
    ["Filter sweep", "Builder", "In review by Coordinator", false],
  ]);
  const { items } = workspace(b.p);
  const held = new Map(work.map((r) => [r.item.id, { wait: r.wait, text: r.text }]));
  expect(
    areaRows(data.areas, items, held)[0]?.chips.map((c) => [
      c.item.title,
      c.state,
      stageText(c.item, items, c.held),
    ]),
  ).toEqual([
    ["Wire jack", "waiting", "Waiting on you"],
    ["Pick knobs", "waiting", "Waiting on Alex"],
    ["Filter sweep", "inWork", "In review by Coordinator"],
  ]);
  expect(chipState(b.item(sweep), items)).toBe("inWork");
  expect(stageText(b.item(sweep), items)).toBe("In review by Coordinator");
  expect(data.waiting).toBe(2);

  // The control room's Waiting on you and the context folder's NOW.md leave it out too.
  const lane = controlRoom(projects, new Map(), 0, ms(0)).find((l) => l.name === "Builder");
  expect(lane?.waiting).toBe(2);
  const page = contextPages(projects, { now: at(0) }).get("NOW.md") ?? "";
  const waits = page.split("## Waiting on the owner")[1]?.split("\n## ")[0] ?? "";
  expect(waits).toContain("Wire jack");
  expect(waits).toContain("Pick knobs");
  expect(waits).not.toContain("Filter sweep");
  expect(waits).not.toContain("Paint case");
});

test("owner work waiting on a person under an agent's review still waits (B58)", () => {
  const b = new Build("Synth");
  const builder = { client: "g1/s1", by: "Builder" };
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const issue = b.add({ title: "Filter sweep", parent: sound });
  // The owner's own subtask, which Builder sends to Review with no reviewer.
  const sub = b.add({ kind: "Subtask", title: "Measure", parent: issue });
  b.run({ type: "claim", id: sub, worker: agent("Builder") }, { ...builder, min: -30 });
  b.run({ type: "review", id: sub, note: "Ready" }, { ...builder, min: -29 });
  // The owner hands the issue to Coordinator, an agent, for review.
  b.edit(issue, { stage: "Review", reviewer: agent("Coordinator") }, { min: -5 });
  const projects = [b.p];
  expect(needsYou({ projects, now: ms(0) }).map((r) => [r.kind, r.title])).toEqual([
    ["verify", "Measure"],
  ]);
  // The subtask's wait wins over the issue's review, in its words, in every view.
  expect(moving(projects, ms(0)).map((r) => [r.item.title, r.state, r.text])).toEqual([
    ["Filter sweep", "waiting", "Waiting on you"],
  ]);
  const data = focus(b.p, rank, at(0));
  const work = inWork(b.p, data.areas, ms(0));
  expect(work.map((r) => [r.item.title, r.text, r.wait])).toEqual([
    ["Filter sweep", "Waiting on you", true],
  ]);
  const { items } = workspace(b.p);
  const held = new Map(work.map((r) => [r.item.id, { wait: r.wait, text: r.text }]));
  expect(areaRows(data.areas, items, held)[0]?.chips.map((c) => [c.state, c.held?.text])).toEqual([
    ["waiting", "Waiting on you"],
  ]);
  expect(data.areas[0]?.current).toMatchObject({ item: { id: sub }, waiting: true });
  // A person named on the subtask is who it waits on.
  b.edit(sub, { reviewer: person("Alex") }, { ...builder, min: -1 });
  expect(moving([b.p], ms(0)).map((r) => [r.state, r.text])).toEqual([
    ["waiting", "Waiting on Alex"],
  ]);
});

test("facts survive a reload of the same project and are rebuilt when its history changes (B58)", () => {
  const b = new Build("Synth");
  b.add({ title: "Filter sweep" });
  const first = facts(b.p);
  // A reload parses the same catalog into new objects: the facts are reused.
  const reloaded = project.parse(JSON.parse(JSON.stringify(b.p)));
  expect(reloaded).not.toBe(b.p);
  expect(facts(reloaded)).toBe(first);
  // A new write changes the stamp, so the facts are rebuilt.
  b.add({ title: "Wire jack" });
  const next = facts(b.p);
  expect(next).not.toBe(first);
  expect([...next.items.values()].map((i) => i.title)).toContain("Wire jack");
  // The same revision with a different last entry, as after a restore and new writes, is rebuilt.
  const fork = project.parse(JSON.parse(JSON.stringify(b.p)));
  const last = fork.history[fork.history.length - 1];
  if (last) last.at = at(5).toISOString();
  expect(facts(fork)).not.toBe(next);
});

test("the area tile, control room and Projects table read returned and held work as Moving does (B70, B73)", () => {
  const b = new Build("Synth");
  const builder = { client: "g1/s1", by: "Builder" };
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const kit = b.add({ kind: "Epic", title: "Kit" });
  const jack = b.add({ title: "Wire jack", parent: sound });
  const tune = b.add({ title: "Tune", parent: kit });
  const paint = b.add({ title: "Paint case", lane: "Next" });
  const drill = b.add({ title: "Drill holes", lane: "Next" });
  b.run({ type: "claim", id: jack, worker: agent("Builder") }, { ...builder, min: -30 });
  b.run({ type: "review", id: jack, note: "Ready", release: true }, { ...builder, min: -20 });
  b.run({ type: "return", id: jack, note: "Changes requested: the left channel" }, { min: -5 });
  b.run({ type: "claim", id: tune, worker: agent("Builder") }, { ...builder, min: -4 });
  b.run({ type: "hold", id: tune, reason: "Wait for the new board" }, { min: -3 });
  b.run({ type: "hold", id: paint, reason: "Colour not chosen" }, { min: -2 });

  // The area tile: the returned review is no one's work in hand until it is claimed.
  const areas = focus(b.p, rank, at(0)).areas;
  expect(areas.find((a) => a.title === "Sound")?.current).toMatchObject({
    item: { id: jack },
    who: agent("Builder"),
    returned: true,
  });
  expect(areas.find((a) => a.title === "Kit")?.current).toMatchObject({ item: { id: tune } });
  expect(areas.find((a) => a.title === "Kit")?.current).not.toHaveProperty("returned");

  // The control room lists it as returned, not as a lease that ended; held work stays
  // where its claim puts it, for the lane to read On hold.
  const [lane] = controlRoom([b.p], new Map(), ms(-60), ms(0));
  expect(lane?.returned.map((i) => i.id)).toEqual([jack]);
  expect(lane?.stalled).toEqual([]);
  expect(lane?.running.map((i) => i.id)).toEqual([tune]);

  // The Projects table skips held work for the next thing to do, as dispatch does...
  const line = () =>
    projectLines([b.p], { now: at(0), rank, completed: () => false, needs: [], moving: [] })[0];
  expect(line()?.next).toEqual({ kind: "item", text: "Drill holes", key: "SY-6", itemId: drill });
  // ...and shows held work, marked, only when nothing else is left.
  b.run({ type: "hold", id: drill, reason: "Wait for the bit" }, { min: 1 });
  expect(line()?.next).toEqual({
    kind: "item",
    text: "Paint case",
    key: "SY-5",
    itemId: paint,
    held: true,
  });
});

test("held work reads On hold, never waiting or moving, and a returned review is not a lapsed claim (B70, B73)", () => {
  const b = new Build("Synth");
  const builder = { client: "g1/s1", by: "Builder" };
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const sweep = b.add({ title: "Filter sweep", parent: sound });
  const jack = b.add({ title: "Wire jack", parent: sound });
  const knobs = b.add({ title: "Pick knobs", parent: sound });
  const paint = b.add({ title: "Paint case", parent: sound });
  // Builder works on the sweep and sends the jack and the knobs to the owner's review.
  for (const id of [sweep, jack, knobs])
    b.run({ type: "claim", id, worker: agent("Builder") }, { ...builder, min: -30 });
  b.run({ type: "review", id: jack, note: "Ready", release: true }, { ...builder, min: -20 });
  b.run({ type: "review", id: knobs, note: "Ready", release: true }, { ...builder, min: -19 });
  // The owner holds the sweep while Builder still holds it, the knobs in Review and the
  // paint before anyone starts it, then sends the jack back for corrections.
  b.run({ type: "hold", id: sweep, reason: "Wait for the new board" }, { min: -10 });
  b.run({ type: "hold", id: knobs, reason: "Check with Alex first" }, { min: -9 });
  b.run({ type: "hold", id: paint, reason: "Colour not chosen" }, { min: -8 });
  b.run({ type: "return", id: jack, note: "Changes requested: the left channel" }, { min: -5 });
  b.run({ type: "progress", id: sweep, note: "Still soldering" }, { ...builder, min: -1 });
  const projects = [b.p];

  // Nothing waits on the owner: the held review is not one, and the returned one is back in Doing.
  expect(needsYou({ projects, now: ms(0) })).toEqual([]);
  expect(ownerRows(projects, at(0))).toEqual([]);
  expect(portfolioRow(b.p, { now: at(0), rank })).toMatchObject({ waiting: 0 });

  // Moving: the held work reads On hold though Builder works on it, and the returned
  // review waits for a claim rather than reading as a lapsed one.
  const rows = moving(projects, ms(0));
  expect(rows.map((r) => [r.item.title, r.agent, r.state])).toEqual([
    ["Filter sweep", "Builder", "held"],
    ["Pick knobs", "Builder", "held"],
    ["Wire jack", "Builder", "returned"],
  ]);
  expect(agentCounts(rows)).toMatchObject({ working: 0, waiting: 0, lapsed: 0, held: 2 });
  expect(summary({ needs: 0, working: 0, lapsed: agentCounts(rows).lapsed, landed: 0 })).toBe(
    "Nothing needs you, no agents are working and nothing landed this week.",
  );

  // In work and the chips say the same, none of it amber.
  const data = focus(b.p, rank, at(0));
  const work = inWork(b.p, data.areas, ms(0));
  expect(work.map((r) => [r.item.title, r.text, r.wait])).toEqual([
    ["Filter sweep", "On hold", false],
    ["Pick knobs", "On hold", false],
    ["Wire jack", "Returned for corrections", false],
  ]);
  const { items } = workspace(b.p);
  const held = new Map(work.map((r) => [r.item.id, { wait: r.wait, text: r.text }]));
  expect(
    areaRows(data.areas, items, held)[0]?.chips.map((c) => [
      c.item.title,
      c.state,
      stageText(c.item, items, c.held),
    ]),
  ).toEqual([
    ["Wire jack", "inWork", "Returned for corrections"],
    ["Filter sweep", "held", "On hold"],
    ["Pick knobs", "held", "On hold"],
    ["Paint case", "held", "On hold"],
  ]);

  // Lifting the hold on the review puts it back in Needs you, with its review note.
  b.run({ type: "unhold", id: knobs }, { min: 1 });
  expect(needsYou({ projects: [b.p], now: ms(2) }).map((r) => [r.kind, r.title, r.line])).toEqual([
    ["verify", "Pick knobs", "Ready"],
  ]);
  // A claim takes the returned review up again; accepting a review lands it.
  b.run({ type: "claim", id: jack, worker: agent("Builder") }, { ...builder, min: 3 });
  expect(moving([b.p], ms(3)).find((r) => r.item.id === jack)?.state).toBe("working");
  b.run({ type: "close", id: knobs }, { min: 4 });
  expect(landed([b.p], ms(5)).rows.map((r) => [r.title, r.by])).toEqual([["Pick knobs", "you"]]);
});

const builder = { client: "g1/s1", by: "Builder" };
const coordinator = { client: "g2/s2", by: "Coordinator" };
const waitsOnDecision = "Waiting on you · decision";
const ask = (id: string, question: string, more: object = {}) =>
  ({
    type: "ask",
    id,
    kind: "decide",
    decide: {
      question,
      options: [{ title: "Volume" }, { title: "Scrubbing" }],
      fallback: "Volume",
    },
    ...more,
  }) as WorkInput;
/** Builder claims the work and sends it to review, which opens a check: the check's ID. */
function deliver(b: Build, id: string, min: number, more: object = {}) {
  const request = crypto.randomUUID();
  b.run({ type: "claim", id, worker: agent("Builder") }, { ...builder, min });
  const review = { type: "review", id, note: "Ready\nmore", release: true, ...more } as WorkInput;
  b.run(review, { ...builder, min: min + 1, id: request });
  return request;
}
const said = (projects: Project[]) =>
  needsYou({ projects, now: ms(0) }).map((r) => [r.kind, r.title, r.line, r.who]);

test("Decide and Verify rows replace Review for new work, and Review shows only while legacy reviews remain (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  const jack = b.add({ title: "Wire jack" }, { min: -90 });
  const knobs = b.add({ title: "Pick knobs" }, { min: -90 });
  const paint = b.add({ title: "Paint case" }, { min: -90 });
  const verify = deliver(b, sweep, -40);
  // Moved into Review by hand, as every review was before B60: no request.
  b.edit(paint, { stage: "Review", worker: agent("Builder") }, { min: -35 });
  // Two questions: the later one stops the work, so it comes first.
  const early = crypto.randomUUID();
  const late = crypto.randomUUID();
  b.run(ask(knobs, "Which knobs?"), { ...builder, min: -30, id: early });
  b.run({ type: "claim", id: jack, worker: agent("Builder") }, { ...builder, min: -20 });
  b.run(ask(jack, "Mono or stereo?", { blocks: true }), { ...builder, min: -10, id: late });

  const rows = needsYou({ projects: [b.p], now: ms(0) });
  expect(rows.map((r) => [r.kind, r.key, r.title, r.line, r.who])).toEqual([
    ["decide", "SY-2", "Mono or stereo?", "Blocks Wire jack", "Builder"],
    ["decide", "SY-3", "Which knobs?", "About Pick knobs", "Builder"],
    ["verify", "SY-1", "Filter sweep", "Ready", "Builder"],
    ["review", "SY-4", "Paint case", "Review Paint case", "Builder"],
  ]);
  // A request's row is the request's, so it opens there; an older review's is its item's.
  expect(rows.map((r) => r.id)).toEqual(
    [late, early, verify, paint].map((id) => `${b.p.id}:${id}`),
  );
  expect(rows.map((r) => r.itemId)).toEqual([jack, knobs, sweep, paint]);
  expect(rows[2]?.since).toBe(ms(-39));
  const labels = () =>
    needFilterCounts(needsYou({ projects: [b.p], now: ms(0) }), {
      approvals: false,
      sessions: false,
    }).map((f) => `${f.label} ${f.count}`);
  expect(labels()).toEqual([
    "All 4",
    "Decide 2",
    "Verify 1",
    "Review 1",
    "Triage 0",
    "Handoff 0",
    "Revisit 0",
  ]);
  // Lifting the hold leaves the question open: it no longer blocks, so the older one leads.
  b.run({ type: "unhold", id: jack }, { min: -5 });
  expect(said([b.p]).slice(0, 2)).toEqual([
    ["decide", "Which knobs?", "About Pick knobs", "Builder"],
    ["decide", "Mono or stereo?", "About Wire jack", "Builder"],
  ]);
  // With the last older review settled, Review goes; Decide and Verify stay at zero.
  b.run({ type: "close", id: paint }, { min: -4 });
  b.run({ type: "close", id: sweep, request: verify }, { min: -3 });
  for (const [id, request] of [
    [jack, late],
    [knobs, early],
  ] as const)
    b.run({ type: "answer", id, request, outcome: "dismissed" }, { min: -2 });
  expect(labels()).toEqual(["All 0", "Decide 0", "Verify 0", "Triage 0", "Handoff 0", "Revisit 0"]);
});

test("marking a handed-off item, or asking about it, keeps its handoff row (B60)", () => {
  const b = new Build("Synth");
  const wire = b.add({ title: "Wire" }, { min: -90 });
  b.run({ type: "claim", id: wire, worker: agent("Builder") }, { ...builder, min: -80 });
  b.run(
    { type: "handoff", id: wire, worker: person("Mika"), note: "Needs a soldering iron" },
    { ...builder, min: -70 },
  );
  const row = ["handoff", "Wire", "Needs a soldering iron", "Builder"];
  const since = () =>
    needsYou({ projects: [b.p], now: ms(0) }).find((r) => r.kind === "handoff")?.since;
  expect(said([b.p])).toEqual([row]);
  b.run({ type: "ownerCheck", id: wire, on: true }, { min: -60 });
  expect(said([b.p])).toEqual([row]);
  const request = crypto.randomUUID();
  b.run(ask(wire, "Leaded solder?"), { ...builder, min: -50, id: request });
  expect(said([b.p])).toEqual([["decide", "Leaded solder?", "About Wire", "Builder"], row]);
  b.run({ type: "answer", id: wire, request, outcome: "dismissed" }, { min: -40 });
  expect(said([b.p])).toEqual([row]);
  // It still waits since it was handed over.
  expect(since()).toBe(ms(-70));
});

test("a question on work in Review leaves the review row in place (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  const paint = b.add({ title: "Paint case" }, { min: -90 });
  deliver(b, sweep, -80);
  // The owner's own review opens no request, so it reads as an older one, with its note.
  b.run({ type: "claim", id: paint, worker: agent("Builder") }, { min: -60 });
  b.run({ type: "review", id: paint, note: "Second coat dry", release: true }, { min: -59 });
  const rows = [
    ["verify", "Filter sweep", "Ready", "Builder"],
    ["review", "Paint case", "Second coat dry", "Builder"],
  ];
  expect(said([b.p])).toEqual(rows);
  b.run(ask(sweep, "Slower sweep?"), { ...builder, min: -50 });
  b.run(ask(paint, "Gloss or matt?"), { ...builder, min: -40 });
  b.run({ type: "ownerCheck", id: paint, on: true }, { min: -30 });
  expect(said([b.p])).toEqual([
    ["decide", "Slower sweep?", "About Filter sweep", "Builder"],
    ["decide", "Gloss or matt?", "About Paint case", "Builder"],
    ...rows,
  ]);
});

test("a Verify waits on you even when the item names an agent reviewer (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep", reviewer: agent("Coordinator") }, { min: -90 });
  const review = deliver(b, sweep, -80);
  expect(said([b.p])).toEqual([]);
  expect(b.item(sweep).check).toEqual({ kind: "review", for: ["Coordinator"] });
  b.run(
    { type: "answer", id: sweep, request: review, outcome: "approved", note: "Reads well" },
    { ...coordinator, min: -70 },
  );
  expect(b.item(sweep).reviewer).toEqual(agent("Coordinator"));
  expect(said([b.p])).toEqual([["verify", "Filter sweep", "Ready", "Builder"]]);
  // Every view and count says it waits on you.
  expect(waiting(b.item(sweep))).toBe(true);
  expect(inAgentReview(b.item(sweep))).toBe(false);
  expect(portfolioRow(b.p, { now: at(0), rank })).toMatchObject({ waiting: 1 });
  expect(moving([b.p], ms(0)).map((r) => [r.state, r.text])).toEqual([
    ["waiting", "Waiting on you"],
  ]);
  const data = focus(b.p, rank, at(0));
  expect(data.waiting).toBe(1);
  expect(inWork(b.p, data.areas, ms(0)).map((r) => [r.text, r.wait])).toEqual([
    ["Waiting on you", true],
  ]);
  const lane = controlRoom([b.p], new Map(), 0, ms(0)).find((l) => l.name === "Builder");
  expect(lane?.waiting).toBe(1);
});

test("agent reviews stay out of every owner count (B60)", () => {
  const b = new Build("Synth");
  // The item names nobody: Coordinator asks Checker and Tester to look before the owner does.
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  b.run({ type: "claim", id: sweep, worker: agent("Builder") }, { ...builder, min: -80 });
  b.edit(sweep, { stage: "Review" }, { ...builder, min: -79 });
  b.run({ type: "release", id: sweep }, { ...builder, min: -78 });
  for (const name of ["Checker", "Tester"])
    b.run({ type: "ask", id: sweep, kind: "review", for: name }, { ...coordinator, min: -70 });
  expect(b.item(sweep).reviewer).toBeNull();
  const projects = [b.p];
  expect(needsYou({ projects, now: ms(0) })).toEqual([]);
  const row = portfolioRow(b.p, { now: at(0), rank });
  expect([row.waiting, row.attention.includes("waiting")]).toEqual([0, false]);
  const rows = moving(projects, ms(0));
  const words = "In review by Checker and Tester";
  expect(rows.map((r) => [r.agent, r.state, r.text])).toEqual([["Builder", "review", words]]);
  expect(agentCounts(rows)).toMatchObject({ waiting: 0, review: 1 });
  const data = focus(b.p, rank, at(0));
  expect(data.waiting).toBe(0);
  expect(data.areas[0]?.current).toMatchObject({ waiting: false });
  expect(inWork(b.p, data.areas, ms(0)).map((r) => [r.text, r.wait])).toEqual([[words, false]]);
  expect(stageText(b.item(sweep), workspace(b.p).items)).toBe(words);
  const lanes = controlRoom(projects, new Map(), 0, ms(0));
  expect(lanes.every((l) => l.waiting === 0)).toBe(true);
  const page = contextPages(projects, { now: at(0) }).get("NOW.md") ?? "";
  expect(page).toContain("Nothing waits on the owner.");
  // Work with no agent as its worker names the first agent reviewing it.
  b.edit(sweep, { worker: null }, { min: -60 });
  expect(moving([b.p], ms(0)).map((r) => [r.agent, r.text])).toEqual([["Checker", words]]);
});

test("a decision hold reads Waiting on you, an owner's hold reads On hold (B60)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const sweep = b.add({ title: "Filter sweep", parent: sound }, { min: -90 });
  const jack = b.add({ title: "Wire jack", parent: sound }, { min: -90 });
  for (const id of [sweep, jack])
    b.run({ type: "claim", id, worker: agent("Builder") }, { ...builder, min: -5 });
  const request = crypto.randomUUID();
  b.run(ask(sweep, "Which sweep?", { blocks: true }), { ...builder, min: -4, id: request });
  b.run({ type: "hold", id: jack, reason: "Wait for the new board" }, { min: -3 });
  expect(holdText(b.item(sweep))).toEqual({ text: waitsOnDecision, wait: true });
  expect(holdText(b.item(jack))).toEqual({ text: "On hold", wait: false });
  expect(holdText(b.item(sound))).toBeNull();
  // A next thing to do says the same, from the little it keeps.
  expect(nextHold({ held: true, waits: true })).toEqual({ text: waitsOnDecision, wait: true });
  expect(nextHold({ held: true })).toEqual({ text: "On hold", wait: false });
  expect(nextHold({})).toBeNull();
  expect([awaitingDecision(b.item(sweep)), onHold(b.item(sweep))]).toEqual([true, false]);
  expect([awaitingDecision(b.item(jack)), onHold(b.item(jack))]).toEqual([false, true]);

  const rows = moving([b.p], ms(0));
  expect(rows.map((r) => [r.item.title, r.agent, r.state, r.text])).toEqual([
    ["Filter sweep", "Builder", "waiting", waitsOnDecision],
    ["Wire jack", "Builder", "held", undefined],
  ]);
  const data = focus(b.p, rank, at(0));
  const work = inWork(b.p, data.areas, ms(0));
  expect(work.map((r) => [r.item.title, r.text, r.wait])).toEqual([
    ["Filter sweep", waitsOnDecision, true],
    ["Wire jack", "On hold", false],
  ]);
  const { items } = workspace(b.p);
  expect([sweep, jack].map((id) => chipState(b.item(id), items))).toEqual(["waiting", "held"]);
  expect([sweep, jack].map((id) => stageText(b.item(id), items))).toEqual([
    waitsOnDecision,
    "On hold",
  ]);
  // The area waits on you; no reviewer or worker stands in for you.
  expect(data.areas[0]?.current).toMatchObject({ item: { id: sweep }, who: null, waiting: true });
  // The control room counts the question once, not the held work as a review too.
  const lane = controlRoom([b.p], new Map(), 0, ms(0)).find((l) => l.name === "Builder");
  expect(lane?.waiting).toBe(1);
  // The owner's own hold takes the question's place; the question stays open.
  b.run({ type: "hold", id: sweep, reason: "After the show" }, { min: -2 });
  expect(moving([b.p], ms(0)).map((r) => r.state)).toEqual(["held", "held"]);
  expect(said([b.p])).toEqual([["decide", "Which sweep?", "About Filter sweep", "Builder"]]);
});

test("work not started that waits for a decision still reads as waiting (B60)", () => {
  const b = new Build("Synth");
  const sound = b.add({ kind: "Epic", title: "Sound" });
  const sweep = b.add({ title: "Filter sweep", parent: sound }, { min: -90 });
  // Builder holds its own step under the owner's work, and asks from there.
  b.run({ type: "claim", id: sweep, worker: agent("Builder") }, { ...builder, min: -80 });
  const step = b.add(
    { kind: "Subtask", title: "Measure", parent: sweep },
    { ...builder, min: -79 },
  );
  b.edit(sweep, { stage: "To do", worker: agent("Builder") }, { ...builder, min: -78 });
  b.run({ type: "claim", id: step, worker: agent("Builder") }, { ...builder, min: -5 });
  b.run(ask(step, "Which sweep?", { blocks: true }), { ...builder, min: -4 });
  expect(b.item(sweep)).toMatchObject({ stage: "To do", hold: expect.any(String) });
  expect(said([b.p])).toEqual([["decide", "Which sweep?", "Blocks Filter sweep", "Builder"]]);
  expect(moving([b.p], ms(0)).map((r) => [r.item.title, r.state, r.text])).toEqual([
    ["Filter sweep", "waiting", waitsOnDecision],
  ]);
  const data = focus(b.p, rank, at(0));
  expect(data.waiting).toBe(1);
  expect(data.areas[0]?.current).toMatchObject({ item: { id: sweep }, waiting: true });
});

test("a held item's Verify leaves Needs you and its question stays (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  b.run({ type: "claim", id: sweep, worker: agent("Builder") }, { ...builder, min: -30 });
  const request = crypto.randomUUID();
  b.run(ask(sweep, "Which sweep?", { blocks: true }), { ...builder, min: -20, id: request });
  // The live claim carries on under the hold, so the work can still be sent for a check.
  b.run({ type: "review", id: sweep, note: "Ready" }, { ...builder, min: -10 });
  const question = ["decide", "Which sweep?", "Blocks Filter sweep", "Builder"];
  const check = ["verify", "Filter sweep", "Ready", "Builder"];
  expect(said([b.p])).toEqual([question]);
  // The answer lifts the hold, and the check appears.
  b.run({ type: "answer", id: sweep, request, outcome: "dismissed" }, { min: -5 });
  expect(said([b.p])).toEqual([check]);
  // The owner's own hold shows on the project page and in Moving, so the check leaves there too.
  b.run({ type: "hold", id: sweep, reason: "After the show" }, { min: -4 });
  expect(said([b.p])).toEqual([]);
  expect(moving([b.p], ms(0)).map((r) => r.state)).toEqual(["held"]);
  const areas = focus(b.p, rank, at(0)).areas;
  expect(inWork(b.p, areas, ms(0)).map((r) => r.text)).toEqual(["On hold"]);
  b.run({ type: "unhold", id: sweep }, { min: -3 });
  expect(said([b.p])).toEqual([check]);
});

test("a check on held work that no page lists stays in Needs you and says it is on hold (B60)", () => {
  const b = new Build("Synth");
  const epic = b.add({ kind: "Epic", title: "Sound" }, { min: -90 });
  const issue = b.add({ title: "Filter sweep", parent: epic }, { min: -90 });
  const sub = b.add({ kind: "Subtask", title: "Measure", parent: issue }, { min: -90 });
  deliver(b, sub, -50);
  deliver(b, epic, -40);
  // Builder goes on with the issue, which is what Moving and the project page show.
  b.run({ type: "claim", id: issue, worker: agent("Builder") }, { ...builder, min: -5 });
  // A full-access agent may hold the owner's work (ADR 0046), and that must not hide the check.
  for (const id of [sub, epic])
    b.run({ type: "hold", id, reason: "Not yet\nmore" }, { ...coordinator, min: -4 });
  expect(moving([b.p], ms(0)).map((r) => [r.item.title, r.state])).toEqual([
    ["Filter sweep", "working"],
  ]);
  expect(said([b.p])).toEqual([
    ["verify", "Measure", "On hold: Not yet", "Builder"],
    ["verify", "Sound", "On hold: Not yet", "Builder"],
  ]);
  // A check opened on an idea an agent had put away is not lost either. On what the owner puts
  // away nobody begins any more (B64).
  const idea = b.add({ title: "Ladder variant" }, { min: -90 });
  b.run({ type: "dismiss", id: idea }, { ...coordinator, min: -80 });
  deliver(b, idea, -3);
  expect(said([b.p]).at(-1)).toEqual(["verify", "Ladder variant", "Ready", "Builder"]);
});

test("an open question on finished work still shows (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  const idea = b.add({ title: "Ladder variant" }, { min: -90 });
  b.run(ask(sweep, "Slower next time?"), { ...builder, min: -30 });
  b.run(ask(idea, "Worth trying?"), { ...builder, min: -20 });
  b.edit(sweep, { stage: "Done" }, { min: -10 });
  b.run({ type: "dismiss", id: idea }, { min: -9 });
  expect(said([b.p])).toEqual([
    ["decide", "Slower next time?", "About Filter sweep", "Builder"],
    ["decide", "Worth trying?", "About Ladder variant", "Builder"],
  ]);
});

test("a check passed on by a reviewer names the worker and what it delivered (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep", reviewer: agent("Coordinator") }, { min: -90 });
  const review = deliver(b, sweep, -80, {
    verify: { test: "Turn the knob", build: "D:\\builds\\sweep" },
    candidate: "8c1941c",
    concerns: ["skipped-tests"],
  });
  const verify = crypto.randomUUID();
  b.run(
    { type: "answer", id: sweep, request: review, outcome: "approved", note: "Reads well" },
    { ...coordinator, min: -70, id: verify },
  );
  expect(said([b.p])).toEqual([["verify", "Filter sweep", "Ready", "Builder"]]);
  const request = requests(b.p).get(verify);
  if (!request) throw Error("missing");
  // The approver wrote the request, and its words are kept apart from the worker's.
  expect(request.by.agent).toBe("Coordinator");
  expect(sentBy(b.p, request)).toBe("Builder");
  expect(checkText(b.p, request)).toEqual({
    changed: "Ready\nmore",
    test: "Turn the knob",
    build: "D:\\builds\\sweep",
    candidate: "8c1941c",
    concerns: ["skipped-tests"],
    reviewed: { by: "Coordinator", note: "Reads well" },
  });
  // Work moved into Review by hand and approved says only what is known: no change, no note as one.
  const jack = b.add({ title: "Wire jack", stage: "Review" }, { min: -60 });
  const asked = crypto.randomUUID();
  b.run(
    { type: "ask", id: jack, kind: "review", for: "Checker" },
    { ...coordinator, min: -50, id: asked },
  );
  const opened = crypto.randomUUID();
  b.run(
    { type: "answer", id: jack, request: asked, outcome: "approved", note: "Fine by me" },
    { client: "g3/s3", by: "Checker", min: -40, id: opened },
  );
  const bare = requests(b.p).get(opened);
  if (!bare) throw Error("missing");
  expect(checkText(b.p, bare)).toEqual({
    concerns: [],
    reviewed: { by: "Checker", note: "Fine by me" },
  });
  expect(said([b.p]).at(-1)).toEqual(["verify", "Wire jack", "Check Wire jack", "Checker"]);
});

test("every unchecked close shows once under Landed, first, subtasks included (B60)", () => {
  const b = new Build("Synth");
  const epic = b.add({ kind: "Epic", title: "Sound" }, { min: -9_000 });
  const issue = b.add({ title: "Filter sweep", parent: epic }, { min: -9_000 });
  const sub = b.add({ kind: "Subtask", title: "Fix the label", parent: issue }, { min: -9_000 });
  const small = b.add({ title: "Fix the typo" }, { min: -9_000 });
  const mine = Array.from({ length: 9 }, (_, i) => b.add({ title: `Mine ${i}` }, { min: -9_000 }));
  // Coordinator closes the subtask, an issue and the epic; the owner closes nine issues later.
  [sub, small, epic].forEach((id, i) => {
    deliver(b, id, -300 + i * 10);
    b.run({ type: "close", id }, { ...coordinator, min: -295 + i * 10 });
  });
  mine.forEach((id, i) => {
    b.edit(id, { stage: "Done" }, { min: -100 + i });
  });
  const { rows, more, total } = landed([b.p], ms(0));
  expect([rows.length, more, total]).toEqual([8, 4, 12]);
  expect(rows.map((r) => [r.title, r.unchecked])).toEqual([
    ["Sound", "Coordinator"],
    ["Fix the typo", "Coordinator"],
    ["Fix the label", "Coordinator"],
    ...[8, 7, 6, 5, 4].map((i) => [`Mine ${i}`, undefined]),
  ]);
  expect(rows[0]?.by).toBe("Coordinator (agent, s2)");
  // Show all has every one of them, in the same order.
  const whole = landed([b.p], ms(0), Number.POSITIVE_INFINITY);
  expect([whole.rows.length, whole.more]).toEqual([12, 0]);
  expect(whole.rows.slice(0, 8)).toEqual(rows);
  // Progress still counts top-level work alone: neither the subtask nor the epic.
  expect(facts(b.p).top).toEqual({ done: 10, total: 11 });
  // Reopened and closed by the owner, it has been checked: a subtask leaves the list.
  b.edit(sub, { stage: "Doing" }, { min: -5 });
  b.edit(sub, { stage: "Done" }, { min: -4 });
  expect(landed([b.p], ms(0)).rows.map((r) => r.title)).not.toContain("Fix the label");
  // Like everything under Landed, an unchecked close leaves after seven days.
  expect(landed([b.p], ms(7 * 24 * 60)).rows.some((r) => r.unchecked)).toBe(false);
});

test("a row for work waiting on a decision says so when nothing else is left (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep", lane: "Now" }, { min: -90 });
  const jack = b.add({ title: "Wire jack", lane: "Next" }, { min: -90 });
  b.run({ type: "claim", id: sweep, worker: agent("Builder") }, { ...builder, min: -30 });
  b.run(ask(sweep, "Which sweep?", { blocks: true }), { ...builder, min: -20 });
  b.run({ type: "release", id: sweep }, { ...builder, min: -10 });
  b.edit(sweep, { stage: "To do" }, { min: -9 });
  const next = () =>
    projectLines([b.p], { now: at(0), rank, completed: () => false, needs: [], moving: [] })[0]
      ?.next;
  expect(next()).toMatchObject({ text: "Wire jack" });
  b.edit(jack, { stage: "Done" }, { min: -8 });
  expect(next()).toEqual({
    kind: "item",
    text: "Filter sweep",
    key: "SY-1",
    itemId: sweep,
    held: true,
    waits: true,
  });
});

test("Agent reviews lists open Reviews and older ones, oldest first, never agent tasks (B60)", () => {
  const b = new Build("Synth");
  const checker = agent("Checker");
  const sweep = b.add({ title: "Filter sweep", reviewer: checker }, { min: -90 });
  const review = deliver(b, sweep, -80);
  // An older review: the owner moved it into Review by hand, with an agent to look at it.
  const paint = b.add({ title: "Paint case", reviewer: checker }, { min: -90 });
  b.edit(paint, { stage: "Review" }, { min: -85 });
  b.run({ type: "comment", id: paint, note: "No hurry" }, { min: -20 });
  // The owner's to check, and Builder's own task in Checker's review.
  deliver(b, b.add({ title: "Wire jack" }, { min: -90 }), -60);
  const parent = b.add({ title: "Pick knobs" }, { min: -90 });
  b.run({ type: "claim", id: parent, worker: agent("Builder") }, { ...builder, min: -50 });
  b.add(
    { kind: "Subtask", title: "Measure", parent, stage: "Review", reviewer: checker },
    { ...builder, min: -49 },
  );
  const rows = agentReviews([b.p]);
  expect(rows.map((r) => [r.key, r.reviewer, r.requester, r.since, r.request?.id])).toEqual([
    ["SY-2", "Checker", null, at(-85).toISOString(), undefined],
    ["SY-1", "Checker", "Builder", at(-79).toISOString(), review],
  ]);
  expect(rows.map((r) => r.id)).toEqual([paint, review].map((id) => `${b.p.id}:${id}`));
  // Each open Review is a row, with the agent it waits for.
  b.run({ type: "ask", id: sweep, kind: "review", for: "Tester" }, { ...coordinator, min: -10 });
  expect(agentReviews([b.p]).map((r) => r.reviewer)).toEqual(["Checker", "Checker", "Tester"]);
  expect(needsYou({ projects: [b.p], now: ms(0) }).map((r) => r.title)).toEqual(["Wire jack"]);
  // The owner can take one over: accepting the work ends its Reviews.
  b.run({ type: "close", id: sweep }, { min: -5 });
  expect(b.item(sweep).stage).toBe("Done");
  expect(agentReviews([b.p]).map((r) => r.item.id)).toEqual([paint]);
});

test("a check whose request is missing still shows, as a review (B60)", () => {
  const b = new Build("Synth");
  const sweep = b.add({ title: "Filter sweep" }, { min: -90 });
  deliver(b, sweep, -40);
  // The item says a Verify is open, but no entry raised it.
  const lost = structuredClone(b.p);
  const work = lost.history.at(-1)?.work;
  if (work && "item" in work) delete work.raise;
  const last = lost.history.at(-1);
  if (last) last.at = at(-38).toISOString();
  expect(requests(lost).size).toBe(0);
  expect(said([lost])).toEqual([["review", "Filter sweep", "Ready", "Builder"]]);
});

test("what waits in a discussion has a filter of its own while there is any (PH-15)", () => {
  const lamp = new Build("Lamp", {});
  const projects = [lamp.p];
  const discussions = [
    {
      projectId: "gone",
      event: "question@b",
      discussion: "b",
      message: "b",
      subject: "Later",
      line: "x",
      who: "App (agent)",
      since: at(1).toISOString(),
    },
    {
      projectId: lamp.p.id,
      event: "mention@c",
      discussion: "a",
      message: "c",
      subject: "Which bus?",
      line: "CAN or ARINC?",
      who: "App (agent)",
      since: at(0).toISOString(),
    },
  ];
  const rows = needsYou({ projects, now: ms(0), discussions }).filter((r) => r.kind === "discuss");
  expect(rows).toMatchObject([
    {
      id: `discuss:${lamp.p.id}:mention@c`,
      title: "Which bus?",
      project: lamp.p.title,
      message: { discussion: "a", id: "c" },
      line: "CAN or ARINC?",
      since: ms(0),
    },
    { title: "Later", project: null },
  ]);
  const bridge = { approvals: true, sessions: true };
  expect(needFilterCounts(rows, bridge).find((f) => f.id === "discuss")?.count).toBe(2);
  expect(needFilterCounts([], bridge).some((f) => f.id === "discuss")).toBe(false);
});
