import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { DroppedNote } from "../packages/contracts/context";
import type { DiscussionsWaiting } from "../packages/contracts/discussions";
import type { PendingRequest } from "../packages/contracts/inbox";
import type { Item, WorkInput } from "../packages/contracts/work";
import { leftWaiting } from "../packages/core/coordinatorPage";
import type { SessionRow } from "../packages/core/harness";
import {
  after,
  groupWords,
  type InboxFilter,
  type InboxInput,
  type InboxKind,
  type InboxRow,
  inboxCount,
  inboxRows,
  inboxView,
  inboxWords,
  unsorted,
} from "../packages/core/inboxPage";
import { amount, needsByProject, needsYou } from "../packages/core/now";
import { lineChanges, planChanges } from "../packages/core/planChanges";
import { planAsk, planChoice } from "../packages/core/plans";
import { requests } from "../packages/core/requests";
import { triageRows } from "../packages/core/triagePage";
import { goesBy } from "./fixtures/levels";
import { asBuilder, bench, issue, thereWhen } from "./fixtures/requirements";
import { TriageDesk } from "./fixtures/triage-desk";

/* The core of the Inbox (B126, W22) and of what a plan changes. Synthetic projects in memory only. */
const at = new Date(2026, 11, 22, 12);
const ms = (minutes: number) => at.getTime() + minutes * 60_000;
const agent = (name: string) => ({ kind: "Agent" as const, name });
const alex = { kind: "Human" as const, name: "Alex" };

const approval = (message: string, minutes: number, more: Partial<PendingRequest> = {}) =>
  ({
    id: crypto.randomUUID(),
    agent: "Builder",
    action: "Bash",
    message,
    detail: "",
    projectId: null,
    project: null,
    created: ms(minutes),
    expires: ms(minutes + 10),
    confirming: false,
    ...more,
  }) satisfies PendingRequest;
function session(name: string, needsYou: boolean, minutes: number, link?: SessionRow["link"]) {
  return {
    session: {
      id: name,
      source: "lookout",
      name,
      cwd: null,
      status: needsYou ? "needs-you" : "working",
      startedAt: ms(minutes),
      statusSince: ms(minutes),
      stale: false,
    },
    ...(link ? { link } : {}),
    presence: { text: needsYou ? "Needs you" : "Working", needsYou },
    harness: "Claude Code",
    quietMs: null,
  } satisfies SessionRow;
}
const dropped = (projectId: string, minutes: number): DroppedNote => ({
  id: "a".repeat(32),
  projectId,
  project: "Synth",
  file: "solder.md",
  text: "The joint is cold",
  size: 17,
  receivedAt: ms(minutes),
});
const talk = (projectId: string, minutes: number): DiscussionsWaiting[number] => ({
  projectId,
  event: "e1",
  discussion: crypto.randomUUID(),
  message: crypto.randomUUID(),
  subject: "Which case fits?",
  line: "Steel or oak?",
  who: "Planner",
  since: new Date(ms(minutes)).toISOString(),
});

/** What the screen puts in: both projects as they are, with a coordinator connected or not. */
function read(d: TriageDesk, more: Partial<InboxInput> = {}): InboxInput {
  const projects = more.projects ?? d.projects();
  const standard = d.judged.standard;
  return {
    projects,
    now: ms(0),
    standard,
    triage: triageRows(projects, { standard: goesBy(standard), there: thereWhen(d.connected) }),
    left: leftWaiting(projects, { standard, coordinator: d.connected, now: ms(0) }),
    ...more,
  };
}
const rowsOf = (d: TriageDesk, more?: Partial<InboxInput>) => inboxRows(read(d, more));
const named = (rows: readonly InboxRow[], title: string) => {
  const row = rows.find((r) => r.title === title);
  if (!row) throw Error(`No row ${title}: ${rows.map((r) => r.title).join(", ")}`);
  return row;
};
const titles = (rows: readonly InboxRow[]) => rows.map((r) => r.title);
/** The titles as a view shows them, by group. */
const shown = (rows: readonly InboxRow[], filter?: InboxFilter) =>
  inboxView(rows, filter).groups.map((g) => [g.id, ...titles(g.rows)]);
const work = (d: TriageDesk, title: string, more: object = {}, on: TriageDesk["other"] = d) =>
  on.issue(title, { lane: "Later", ...more });

/** Every kind once. Synth is left to agents, and in Radio the owner checks everything. */
function everything() {
  const d = new TriageDesk(at);
  d.delegate();
  const { other } = d;
  const { spot } = d.closed("Label the jack", -100);
  d.connect();
  // Two checks for the owner: one of a piece, and one of a whole requirement.
  const quiet = d.need("Quiet when idle");
  d.send(d.piece("Sleep when idle", [quiet]), "Builder", -90);
  const trim = work(d, "Trim the oscillator", { reviewer: alex });
  d.send(trim, "Builder", -80);
  // A coordinator has this one.
  const warm = work(d, "Warm up in the box");
  d.send(warm, "Builder", -70);
  d.idea("Second voice", "", { minutes: -60 });
  const hiss = work(d, "Find the hiss");
  d.ask(hiss, "Metal or plastic?", -55);
  const jack = work(d, "Wire the jack");
  d.claim(jack, -54);
  d.ask(jack, "Mono or stereo?", -53, true);
  // Radio is Hands-on.
  // The owner checks everything in Radio, and still only sees there what an agent passed on (B129).
  const plan = other.act(
    {
      type: "ask",
      id: work(d, "Swap the tuner", {}, other),
      kind: "decide",
      decide: planAsk("Use the smaller one", "Solder it in"),
    } as WorkInput,
    -50,
    "Builder",
  );
  work(d, "Check the dial", { stage: "Review" }, other);
  const glass = work(d, "Order the glass", { stage: "Doing" }, other);
  other.claim(glass, -48);
  other.act({ type: "handoff", id: glass, worker: alex, note: "Needs a card" }, -47, "Builder");
  d.bug("Loud hum", "", { in: other, minutes: -45 });
  const echo = d.idea("Tape echo", "", { in: other, minutes: -44 });
  const why = "Two people asked for it";
  other.act({ type: "triage", id: echo, leave: true, note: why }, -42, "Coordinator");
  other.propose({ title: "Play in the rain" }, "It gets wet", undefined, -43);
  const heat = work(d, "Leave it on overnight", { stage: "Doing" }, other);
  other.claim(heat, -42);
  const wait = { for: "The morning" };
  other.act({ type: "release", id: heat, note: "It's on", wait } as WorkInput, -41, "Builder");
  other.p = { ...other.p, status: "Paused", revisitDate: "2026-12-20" } as Project;
  const input = read(d, {
    pending: [approval("Run the tests", -3, { projectId: d.p.id })],
    sessions: [
      session("busy", false, -9),
      session("asking", true, -8, { projectId: d.p.id, itemId: hiss, by: "key" }),
    ],
    drops: [dropped(d.p.id, -20)],
    discussions: [talk(d.p.id, -10)],
  });
  return { d, input, rows: inboxRows(input), spot, plan };
}

test("every kind has a row with its word, what it opens, where it is and who asks (W22)", () => {
  const { d, rows, input } = everything();
  const table = rows.map((r) => [r.opens.pane, r.word, r.title, r.key, r.project, r.who, !!r.look]);
  expect(table).toEqual([
    ["approve", "Permission", "Run the tests", undefined, "Synth", "Builder", false],
    ["session", "Session", "asking", "SY-6", "Synth", "Claude Code", false],
    ["plan", "Review", "Plan: Swap the tuner", "RA-1", "Radio", "Builder", false],
    ["decide", "Decision", "Mono or stereo?", "SY-7", "Synth", "Builder", false],
    ["decide", "Decision", "Metal or plastic?", "SY-6", "Synth", "Builder", false],
    ["discuss", "Message", "Which case fits?", undefined, "Synth", "Planner", false],
    ["verify", "Review", "Quiet when idle", "SY-R1", "Synth", "Builder", false],
    ["verify", "Review", "Trim the oscillator", "SY-3", "Synth", "Builder", false],
    ["review", "Review", "Check the dial", "RA-2", "Radio", null, false],
    [
      "proposal",
      "Decision",
      "New requirement: Play in the rain",
      "RA-R1",
      "Radio",
      "Builder",
      false,
    ],
    ["entry", "New", "Idea: Tape echo", "RA-5", "Radio", "Builder", false],
    ["handoff", "Handoff", "Order the glass", "RA-3", "Radio", "Builder", false],
    ["wake", "Wake-up", "Leave it on overnight", "RA-6", "Radio", "Builder", false],
    ["note", "New", "Note: solder.md", undefined, "Synth", "unknown sender", false],
    ["revisit", "Decision", "Revisit Radio", undefined, "Radio", null, false],
    ["agents", "Review", "Warm up in the box", "SY-4", "Synth", "Builder", true],
    ["spot", "Review", "Label the jack", "SY-1", "Synth", "Coordinator", true],
    ["entry", "New", "Loud hum", "RA-4", "Radio", "Builder", true],
    ["entry", "New", "Idea: Second voice", "SY-5", "Synth", "Builder", true],
  ]);
  // A note has none once its project is out of Hub, also before Hub is asked for the notes again (B145).
  const [note] = input.drops ?? [];
  const gone = [{ ...note, projectId: crypto.randomUUID() } as DroppedNote];
  expect(inboxRows({ ...input, drops: gone }).map((r) => r.opens.pane)).not.toContain("note");
  // Two kinds are missing here: a project with many entries has a row for them all, and the owner's
  // rules for agents have tests of their own (rulesInbox.test.ts).
  const kinds = new Set<InboxKind>(rows.map((r) => r.opens.pane));
  expect(kinds.size).toBe(15);
  expect(new Set(rows.map((r) => r.word))).toEqual(new Set(inboxWords));
  // Each is there once, in no more projects than there are, and with a time that can be told.
  expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  expect(rows.every((r) => typeof r.since === "number")).toBe(true);
  // A check of a requirement has that one's key, so it names no item for it.
  expect(named(rows, "Quiet when idle")).not.toHaveProperty("itemId");
  expect(named(rows, "Trim the oscillator").itemId).toBeDefined();
  expect(named(rows, "Revisit Radio").since).toBe(new Date(2026, 11, 20).getTime());
  expect(named(rows, "Run the tests")).toMatchObject({ since: ms(-3), expires: ms(7) });
  expect(rows.filter((r) => r.expires).map((r) => r.opens.pane)).toEqual(["approve"]);
  // The pane gets what it shows, without looking for it.
  const { opens } = named(rows, "Loud hum");
  expect(opens.pane === "entry" && opens.row.item.title).toBe("Loud hum");
  // What an agent passed on says who did and why, and nothing else does (B129).
  expect(rows.filter((r) => r.passed).map((r) => [r.title, r.passed])).toEqual([
    ["Idea: Tape echo", { by: "Coordinator", why: "Two people asked for it" }],
  ]);
  expect(d.projects()).toEqual(input.projects);
});

test("what counts is what Needs you counts today, under the same IDs", () => {
  const { d, input, rows } = everything();
  const same = (some: InboxInput) => {
    const counted = inboxRows(some).filter((r) => !r.look);
    const ids = needsYou(some).map((r) => r.id);
    expect(counted.map((r) => r.id).sort()).toEqual(ids.sort());
    expect(inboxCount(inboxRows(some))).toBe(ids.length);
  };
  same(input);
  expect(inboxCount(rows)).toBe(15);
  // With no coordinator, or before Hub knows of one, what agents report is the owner's to answer.
  // What they suggest is not (B129).
  for (const there of [[], undefined]) {
    const triage = triageRows(d.projects(), { standard: goesBy(), there });
    same({ ...input, triage });
    expect(inboxCount(inboxRows({ ...input, triage }))).toBe(16);
  }
  // Nothing is worked out twice where the screen has it, and all of it where it hasn't.
  same({ projects: d.projects(), now: ms(0) });
  same({ projects: [], now: ms(0) });
});

test("one row stands for many reports of a project, and none of them is out of reach (B64)", () => {
  const d = new TriageDesk(at);
  for (const [i, title] of ["Hum", "Hiss", "Crackle", "Pop"].entries())
    d.bug(title, "", { minutes: -40 + i });
  const [group, ...rest] = rowsOf(d);
  expect(rest).toEqual([]);
  expect(group).toMatchObject({ title: "4 bugs to look at", word: "New", who: null });
  expect(group?.since).toBe(ms(-40));
  expect(group?.opens.pane === "group" && group.opens.row.entries.map((e) => e.title)).toEqual([
    "Hum",
    "Hiss",
    "Crackle",
    "Pop",
  ]);
});

test("an answer takes one off every count, also where several share a row (W22)", () => {
  const d = new TriageDesk(at);
  const reports = [1, 2, 3, 4, 5, 6].map((n) => d.bug(`Hum ${n}`, "", { minutes: -60 + n }));
  const counts = () => {
    const input = { projects: d.projects(), now: ms(0) };
    const rows = inboxRows(input);
    const view = inboxView(rows);
    const needs = needsYou(input);
    return {
      rows: rows.length,
      all: [
        inboxCount(rows),
        view.count,
        view.groups.reduce((n, g) => n + g.count, 0),
        inboxView(rows, { kind: "Permission" }).outside.kind,
        inboxView(rows, { projects: ["another"] }).outside.projects,
        amount(needs),
        needsByProject(needs).get(d.p.id) ?? 0,
      ],
    };
  };
  const seen = [counts()];
  for (const id of reports) {
    d.decide(id, { outcome: "drop" }, 0, "");
    seen.push(counts());
  }
  expect(seen.map(({ all }) => [...new Set(all)])).toEqual([[6], [5], [4], [3], [2], [1], [0]]);
  // They share a row while there are more than three.
  expect(seen.map(({ rows }) => rows)).toEqual([1, 1, 1, 3, 2, 1, 0]);
});

test("a question stops an agent when it holds its work, and a plan while nobody may start", () => {
  const { d, rows, input } = everything();
  expect(named(rows, "Mono or stereo?").stops).toBe(true);
  expect(named(rows, "Metal or plastic?").stops).toBe(false);
  expect(named(rows, "Plan: Swap the tuner").stops).toBe(true);
  // The owner checks less there by now, so an agent may start without an answer.
  d.other.act({ type: "level", level: "delegated" }, -1);
  const plan = named(rowsOf(d), "Plan: Swap the tuner");
  expect(plan.stops).toBe(false);
  // Their default says so too, where the project has none of its own.
  d.other.act({ type: "level", level: null }, -1);
  for (const [level, stops] of [
    ["hands-on", true],
    ["checkpoints", false],
  ] as const) {
    const now = rowsOf(d, { standard: { level } });
    expect(named(now, "Plan: Swap the tuner").stops, level).toBe(stops);
  }
  // A held approval and a session that waits stop one by what they are.
  const always = rows.filter((r) => r.stops).map((r) => r.opens.pane);
  expect(always).toEqual(["approve", "session", "plan", "decide"]);
  expect(input.sessions).toHaveLength(2);
});

test("a check stops an agent when planned work can't start before it", () => {
  const d = new TriageDesk(at);
  const trim = work(d, "Trim it");
  d.send(trim, "Builder", -50);
  const stops = (title = "Trim it") => named(rowsOf(d), title).stops;
  expect(stops()).toBe(false);
  // In an epic under Later nobody would start it anyway.
  const epic = work(d, "Print the case", { kind: "Epic" });
  const next = work(d, "Tune it", { parent: epic, dependencies: [trim] });
  expect(stops()).toBe(false);
  d.change(epic, { lane: "Next" });
  expect(stops()).toBe(true);
  // The owner's own hold is what keeps it then.
  d.act({ type: "hold", id: next, reason: "Not yet" }, -7);
  expect(stops()).toBe(false);
  d.act({ type: "unhold", id: next }, -6);
  expect(stops()).toBe(true);
  // Someone takes it out of the plan again.
  d.change(next, { dependencies: [] });
  expect(stops()).toBe(false);
});

test("a check stops an agent while its work holds files that planned work writes (B72)", () => {
  const d = new TriageDesk(at);
  const trim = work(d, "Trim it", { resources: ["board/osc"] });
  d.send(trim, "Builder", -50);
  const other = work(d, "Move the board", { lane: "Now", resources: ["case"] });
  const stops = () => named(rowsOf(d), "Trim it").stops;
  expect(stops()).toBe(false);
  d.change(other, { resources: ["board"] });
  expect(stops()).toBe(true);
});

test("a check of a whole requirement stops an agent when any of its pieces does", () => {
  const d = new TriageDesk(at);
  const { trim, warm } = d.three();
  const title = "Stay in tune for an hour";
  expect(named(rowsOf(d), title).stops).toBe(false);
  work(d, "Close the case", { lane: "Next", dependencies: [warm] });
  expect(named(rowsOf(d), title).stops).toBe(true);
  expect(trim).not.toBe(warm);
});

test("so does a bug the same answer closes, and a report merged into the work it checks", () => {
  const d = new TriageDesk(at);
  const { tune, trim, checks } = d.three();
  const bug = d.fail(tune, checks[0] ?? "", "It drifts when cold", -25);
  const title = "Stay in tune for an hour";
  d.send(trim, "Builder", -20);
  const check = named(rowsOf(d), title);
  expect(check.opens.pane === "verify" && check.opens.row.check?.closes).toEqual([bug]);
  expect(check.stops).toBe(false);
  work(d, "Close the case", { lane: "Next", dependencies: [bug] });
  expect(named(rowsOf(d), title).stops).toBe(true);

  const e = new TriageDesk(at);
  const board = work(e, "Trim it");
  const hum = e.bug("Loud hum", "", { minutes: -60 });
  work(e, "Tune it", { lane: "Next", dependencies: [hum] });
  e.decide(hum, { outcome: "merge", into: board, note: "The same" }, -55, "");
  e.send(board, "Builder", -50);
  expect(rowsOf(e).map((r) => [r.title, r.stops])).toEqual([["Trim it", true]]);
});

test("a row names the issues that wait for it directly, and none that is answered with it (B143)", () => {
  const d = new TriageDesk(at);
  const board = work(d, "Trim it", { stage: "Review" });
  const holds = (title: string) => named(rowsOf(d), title).holds?.map((id) => d.item(id).title);
  expect(named(rowsOf(d), "Trim it")).not.toHaveProperty("holds");
  // Its epic is under Later, so it holds nobody up yet.
  const epic = work(d, "Print the case", { kind: "Epic" });
  const drill = work(d, "Drill it", { parent: epic, dependencies: [board] });
  expect(holds("Trim it")).toBeUndefined();
  // Something that is planned needs that first, and one more waits for the board itself. What is
  // planned to start next comes before what isn't.
  work(d, "Mount it", { lane: "Now", dependencies: [drill] });
  work(d, "Paint it", { lane: "Next", dependencies: [board] });
  expect(holds("Trim it")).toEqual(["Paint it", "Drill it"]);
  // On hold it stands still because of that.
  d.act({ type: "hold", id: drill, reason: "No drill" } as WorkInput, -1, "");
  expect(holds("Trim it")).toEqual(["Paint it"]);
  // Two reports in one row: what waits for either is named once.
  const [hiss, pop] = [d.bug("Hiss"), d.bug("Pop")];
  for (const id of [hiss, pop]) d.decide(id, { leave: true, note: "Two people heard it" });
  work(d, "Tune it", { lane: "Now", dependencies: [hiss, pop] });
  const both = rowsOf(d).filter((r) => r.holds?.some((id) => d.item(id).title === "Tune it"));
  expect(both.map((r) => r.holds?.length)).toEqual(both.map(() => 1));
  expect(both.length).toBeGreaterThan(0);
});

test("an old review, a handoff and a report stop an agent only by the work that waits for them", () => {
  const d = new TriageDesk(at);
  const dial = work(d, "Check the dial", { stage: "Review" });
  const glass = work(d, "Order the glass");
  d.claim(glass, -48);
  d.act({ type: "handoff", id: glass, worker: alex, note: "Needs a card" }, -47, "Builder");
  const [hum, echo] = [d.bug("Loud hum"), d.idea("Tape echo")];
  const all = ["Check the dial", "Order the glass", "Loud hum", "Idea: Tape echo"];
  const stops = () => all.map((title) => named(rowsOf(d), title).stops);
  expect(stops()).toEqual([false, false, false, false]);
  for (const id of [dial, glass, hum]) work(d, "After it", { lane: "Now", dependencies: [id] });
  expect(stops()).toEqual([true, true, true, false]);
  // Planned work under an entry waits for that as well.
  d.act(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Splice it", parent: echo, lane: "Next" },
    } as WorkInput,
    -5,
  );
  expect(stops()).toEqual([true, true, true, true]);
  // It comes among those that stop an agent once it is the owner's to answer (B129).
  const first = () => inboxView(rowsOf(d)).groups[0]?.rows.map((r) => r.title);
  expect(first()).not.toContain("Idea: Tape echo");
  d.decide(echo, { leave: true, note: "Two people asked for it" });
  expect(first()).toContain("Idea: Tape echo");
  // So does one that is gathered with others.
  for (const title of ["Hiss", "Pop"]) d.bug(title);
  expect(named(rowsOf(d), "4 bugs and ideas to look at").stops).toBe(true);
});

test("what agents have is only worth a look, with why nobody came for it (B63)", () => {
  const { d, rows, spot } = everything();
  const row = named(rows, "Warm up in the box");
  expect(row).toMatchObject({ look: true, stops: false });
  expect(row.opens).not.toHaveProperty("why");
  // Nobody is there to check it.
  d.connect(false);
  const { opens } = named(rowsOf(d), "Warm up in the box");
  expect(opens.pane === "agents" && opens.why).toBe("nobody");
  // Planned work that waits for it is no reason to put it among what waits for the owner.
  const { itemId = "" } = row;
  work(d, "After it", { lane: "Now", dependencies: [itemId] });
  const held = named(rowsOf(d), "Warm up in the box");
  expect(held).toMatchObject({ look: true, stops: true });
  expect(inboxView([held]).groups.map((g) => g.id)).toEqual(["look"]);
  // The spot check leaves after two weeks, unless the owner has it open.
  const late = ms(14 * 24 * 60);
  const id = `${d.p.id}:${spot}`;
  const has = (more: Partial<InboxInput>) => rowsOf(d, more).some((r) => r.id === id);
  expect([has({}), has({ now: late }), has({ now: late, open: id })]).toEqual([true, false, true]);
});

test("whom an entry waits for is asked in one place, and every entry has a row (W23)", () => {
  const { d, input, rows } = everything();
  const triage = input.triage ?? [];
  const sorted = triage.filter(unsorted).map((r) => r.title);
  // At every level what an agent files is sorted first, until one passes it on (B129).
  expect(sorted).toEqual(["Loud hum", "Second voice"]);
  const looked = rows.filter((r) => r.look && r.opens.pane === "entry");
  expect(titles(looked)).toEqual(["Loud hum", "Idea: Second voice"]);
  expect(looked.every((r) => r.unsorted)).toBe(true);
  expect(rows.filter((r) => r.unsorted)).toHaveLength(2);
  for (const one of triage) expect(rows.some((r) => r.id === one.id)).toBe(true);
  // Once a coordinator leaves it to the owner, it is theirs.
  const idea = looked[1]?.itemId ?? "";
  // Until then planned work that waits for it waits for the coordinator.
  work(d, "After it", { lane: "Now", dependencies: [idea] });
  expect(named(rowsOf(d), "Idea: Second voice")).toMatchObject({ look: true, stops: true });
  d.decide(idea, { leave: true, note: "It is a big one" });
  const theirs = named(rowsOf(d), "Idea: Second voice");
  expect(theirs).not.toHaveProperty("look");
  expect(theirs.stops).toBe(true);
});

test("work in an agent's review that was handed to a person has one row, which counts", () => {
  const d = new TriageDesk(at);
  const id = work(d, "Check the dial", { reviewer: agent("Checker") });
  // The owner's own review asks for no check, as none did before B60.
  d.act({ type: "claim", id, worker: { kind: "Human", name: "Owner" } }, -7);
  d.act({ type: "review", id, note: "Ready" }, -6);
  expect(rowsOf(d).map((r) => [r.opens.pane, !!r.look])).toEqual([["agents", true]]);
  d.act({ type: "handoff", id, worker: alex, note: "Yours" }, -5);
  expect(rowsOf(d).map((r) => [r.opens.pane, !!r.look])).toEqual([["handoff", false]]);
  // The same where an agent asked for the check.
  const dial = work(d, "Check the other dial", { reviewer: agent("Checker") });
  d.act({ type: "claim", id: dial, worker: agent("Builder") }, -5, "Builder");
  d.act({ type: "review", id: dial, note: "Ready", verify: { changed: "It fits" } }, -4, "Builder");
  const its = () => rowsOf(d).filter((r) => r.itemId === dial);
  expect(its().map((r) => [r.opens.pane, !!r.look])).toEqual([["agents", true]]);
  d.act({ type: "handoff", id: dial, worker: alex, note: "Yours" }, -3, "Builder");
  expect(its().map((r) => [r.opens.pane, !!r.look])).toEqual([["handoff", false]]);
});

test("what stops work is found through work that waits for an epic under Later", () => {
  const d = new TriageDesk(at);
  const last = work(d, "Wind the coil");
  d.send(last, "Builder", -50);
  const epic = work(d, "Print the case", { kind: "Epic" });
  const between = work(d, "Fit the coil", { parent: epic, dependencies: [last] });
  const stops = () => named(rowsOf(d), "Wind the coil").stops;
  expect(stops()).toBe(false);
  work(d, "Play a note", { lane: "Now", dependencies: [between] });
  expect(stops()).toBe(true);
  // On hold it stands still because of that.
  d.act({ type: "hold", id: between, reason: "Not yet" }, -1);
  expect(stops()).toBe(false);
});

/** A row as a view needs it. */
const made = (id: string, since: number | null, more: Partial<InboxRow> = {}): InboxRow => ({
  id,
  opens: { pane: "approve", request: approval(id, 0) },
  word: "Decision",
  title: id,
  projectId: "a",
  project: "A",
  who: null,
  since,
  stops: false,
  ...more,
});

test("what stops an agent comes first, the oldest first, and an approval before it runs out", () => {
  const rows = [
    made("new", 90),
    made("old", 10),
    made("blocked", 50, { stops: true }),
    made("early", 5, { stops: true }),
    made("soon", 80, { stops: true, expires: 100 }),
    made("sooner", 85, { stops: true, expires: 95 }),
    made("glance", 1, { look: true }),
    made("raw", 2, { look: true, unsorted: true }),
    made("unknown", null),
  ];
  expect(shown(rows)).toEqual([
    ["stops", "sooner", "soon", "early", "blocked"],
    ["waits", "old", "new", "unknown"],
    ["look", "glance"],
    ["unsorted", "raw"],
  ]);
  expect(shown(rows, { order: "newest" })).toEqual([
    ["all", "new", "sooner", "soon", "blocked", "old", "early", "unknown"],
    ["look", "glance"],
    ["unsorted", "raw"],
  ]);
  const view = inboxView(rows);
  expect(view.count).toBe(7);
  expect(view.groups.map((g) => g.count)).toEqual([4, 3, 1, 1]);
  expect(view.outside).toEqual({ projects: 0, kind: 0 });
  expect(Object.keys(groupWords)).toEqual(["stops", "waits", "all", "look", "unsorted"]);
  // The rows as they came stay as they are.
  expect(rows[0]?.id).toBe("new");
});

test("rows of the same time keep their order, however they come in", () => {
  const rows = ["c", "a", "d", "b"].map((id) => made(id, 10));
  const orders = [rows, [...rows].reverse(), [...rows.slice(2), ...rows.slice(0, 2)]];
  for (const list of orders)
    for (const order of ["stops", "newest"] as const)
      expect(shown(list, { order })[0]?.slice(1)).toEqual(["a", "b", "c", "d"]);
});

test("a choice of projects and a kind say how much they leave out", () => {
  const rows = [
    made("a1", 1),
    made("a2", 2, { word: "Review" }),
    made("b1", 3, { projectId: "b" }),
    made("c1", 4, { projectId: "c", word: "Review" }),
    made("none", 5, { projectId: null }),
    made("a3", 6, { look: true }),
    made("c2", 7, { projectId: "c", look: true }),
  ];
  const view = (filter: InboxFilter) => {
    const { groups, count, outside } = inboxView(rows, filter);
    // Nothing that waits is left out without a word.
    expect(count + outside.projects + outside.kind).toBe(inboxCount(rows));
    return [groups.flatMap((g) => titles(g.rows)), count, outside.projects, outside.kind];
  };
  expect(view({})).toEqual([["a1", "a2", "b1", "c1", "none", "a3", "c2"], 5, 0, 0]);
  expect(view({ projects: [] })).toEqual(view({}));
  expect(view({ projects: ["a"] })).toEqual([["a1", "a2", "a3"], 2, 3, 0]);
  expect(view({ projects: ["a", "c"] })).toEqual([["a1", "a2", "c1", "a3", "c2"], 3, 2, 0]);
  expect(view({ kind: "Review" })).toEqual([["a2", "c1"], 2, 0, 3]);
  expect(view({ projects: ["a"], kind: "Review" })).toEqual([["a2"], 1, 3, 1]);
  expect(view({ projects: ["gone"] })).toEqual([[], 0, 5, 0]);
  expect(inboxView([])).toEqual({ groups: [], count: 0, outside: { projects: 0, kind: 0 } });
});

test("the next row opens after an answer, else the one before, else none", () => {
  const rows = [made("a", 1, { stops: true }), made("b", 2), made("c", 3)];
  const view = inboxView(rows);
  expect(["a", "b", "c"].map((id) => after(view, id)?.id)).toEqual(["b", "c", "b"]);
  expect(after(inboxView([made("a", 1)]), "a")).toBeUndefined();
  expect(after(inboxView([]), "a")).toBeUndefined();
  // In the other order it is the one below there.
  const newest = inboxView(rows, { order: "newest" });
  expect(["c", "b", "a"].map((id) => after(newest, id)?.id)).toEqual(["b", "a", "b"]);
  // What is worth a look comes up after its own kind only.
  const more = inboxView([...rows, made("x", 0, { look: true }), made("y", 1, { look: true })]);
  expect(["c", "x", "y"].map((id) => after(more, id)?.id)).toEqual(["b", "y", "x"]);
  const alone = inboxView([made("a", 1), made("x", 0, { look: true })]);
  expect([after(alone, "a"), after(alone, "x")]).toEqual([undefined, undefined]);
});

test("the next row holds while agents write at the same time", () => {
  const rows = ["a", "b", "c", "d"].map((id, i) => made(id, i));
  const was = inboxView(rows);
  const now = (...list: InboxRow[]) => inboxView(list);
  const [a, , c, d] = rows as [InboxRow, InboxRow, InboxRow, InboxRow];
  // The one below is gone as well, so it is the one after that.
  expect(after(was, "b", now(a, d))?.id).toBe("d");
  expect(after(was, "c", now(a))?.id).toBe("a");
  // Something new above doesn't come in between.
  const urgent = made("urgent", 9, { stops: true });
  expect(after(was, "b", now(urgent, a, c, d))?.id).toBe("c");
  // Nothing of the old list is left.
  expect(after(was, "b", now(urgent))?.id).toBe("urgent");
  expect(after(was, "b", now())).toBeUndefined();
  // The answer isn't saved yet, or the row was gone before.
  expect(after(was, "b", was)?.id).toBe("c");
  expect(after(was, "gone", now(c, d))?.id).toBe("c");
});

test("a row that an agent's write gave another ID is still the next one", () => {
  const d = new TriageDesk(at);
  const first = work(d, "First");
  d.send(first, "Builder", -90);
  d.bug("Hum", "", { minutes: -40 });
  for (const [i, title] of ["Hiss", "Crackle"].entries()) d.bug(title, "", { minutes: -30 + i });
  const was = inboxView(rowsOf(d));
  const top = named(rowsOf(d), "First").id;
  expect(after(was, top)?.title).toBe("Hum");
  // A fourth report gathers them in one row.
  d.bug("Pop", "", { minutes: -1 });
  expect(after(was, top, inboxView(rowsOf(d)))?.title).toBe("4 bugs to look at");

  // An earlier piece of the same requirement joins the check that was to come next.
  const e = new TriageDesk(at);
  const tune = e.need("Stay in tune");
  const early = work(e, "Trim it");
  e.send(early, "Builder", -80);
  e.send(e.piece("Log it", [tune]), "Builder", -70);
  e.send(work(e, "Paint it"), "Builder", -90);
  const list = inboxView(rowsOf(e));
  const answered = named(rowsOf(e), "Trim it").id;
  const check = after(list, answered);
  expect(check?.title).toBe("Stay in tune");
  const other = named(rowsOf(e), "Paint it").id;
  e.act({ type: "cite", id: early, add: [tune] }, -1);
  const joined = after(list, other, inboxView(rowsOf(e)));
  expect(joined?.title).toBe("Stay in tune");
  expect(joined?.id).not.toBe(check?.id);
});

/* What a plan changes. */

const marks = (before: string, after: string) => {
  const { lines, changes } = lineChanges(before, after);
  const sign = { same: " ", added: "+", taken: "-" };
  return [changes, ...lines.map(({ mark, text }) => `${sign[mark]}${text}`)];
};
test("a plan is marked line by line, and lines next to each other are one change", () => {
  const before = "A second layer\n\n1. The corner key\n2. A light\n3. The first layer";
  const now =
    "A second layer\n\n1. The corner key\n2. The knob's light\n3. The first layer\n4. Letting go";
  expect(marks(before, now)).toEqual([
    2,
    " A second layer",
    " ",
    " 1. The corner key",
    "-2. A light",
    "+2. The knob's light",
    " 3. The first layer",
    "+4. Letting go",
  ]);
  expect(marks("a\nb\nc", "a\nb\nc")).toEqual([0, " a", " b", " c"]);
  expect(marks("a\nb\nc", "c")).toEqual([1, "-a", "-b", " c"]);
  expect(marks("b", "a\nb\nc")).toEqual([2, "+a", " b", "+c"]);
  // What was taken away comes before what took its place, also where more than one line did.
  expect(marks("a\nb\nc\nz", "x\ny\nz")).toEqual([1, "-a", "-b", "-c", "+x", "+y", " z"]);
  expect(marks("same\nsame\nsame", "same\nsame")).toEqual([1, " same", " same", "-same"]);
});

test("space nobody can see is no change", () => {
  expect(marks("a\nb", "a  \n\n\nb\n")).toEqual([0, " a  ", " ", " b"]);
  expect(marks("a\n\nb", "a\nb")).toEqual([0, " a", " b"]);
  expect(marks("a\r\nb", "a\nb")).toEqual([0, " a", " b"]);
  // How far a line is moved in can be seen.
  expect(marks("a\nb", "a\n  b")).toEqual([1, " a", "-b", "+  b"]);
  expect([marks("", "a"), marks("a", "\n"), marks("", " ")]).toEqual([[1, "+a"], [1, "-a"], [0]]);
});

test("what is shown is the new plan and what was taken from the old one, whatever they are", () => {
  let seed = 7;
  const dice = (n: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((seed / 2_147_483_648) * n);
  };
  const text = () => Array.from({ length: 1 + dice(12) }, () => "abcd"[dice(4)]).join("\n");
  for (let i = 0; i < 500; i++) {
    const [before, now] = [text(), text()];
    const { lines, changes } = lineChanges(before, now);
    const without = (mark: string) =>
      lines
        .filter((line) => line.mark !== mark)
        .map((line) => line.text)
        .join("\n");
    expect(without("taken")).toBe(now);
    expect(without("added")).toBe(before);
    expect(changes === 0).toBe(before === now);
  }
});

test("long and hostile plans are held against each other in bounded time", () => {
  const started = performance.now();
  // The longest a plan can be: 4,000 characters, so 2,000 lines.
  const lines = (n: number, of: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => of(i));
  const most = lineChanges(
    lines(2000, (i) => "abc"[i % 3] ?? "").join("\n"),
    lines(2000, (i) => "cbd"[i % 3] ?? "").join("\n"),
  );
  expect(most.changes).toBeGreaterThan(1);
  // Past that it is one change, with nothing left out.
  const [long, other] = [lines(60_000, (i) => `a${i}`), lines(60_000, (i) => `b${i}`)];
  const past = lineChanges(["top", ...long, "end"].join("\n"), ["top", ...other, "end"].join("\n"));
  expect(past.changes).toBe(1);
  expect(past.lines).toHaveLength(120_002);
  expect(past.lines[0]).toEqual({ mark: "same", text: "top" });
  expect(lineChanges("", long.join("\n")).changes).toBe(1);
  expect(lineChanges("x".repeat(1_000_000), "y".repeat(1_000_000)).changes).toBe(1);
  expect(performance.now() - started).toBeLessThan(20_000);
}, 60_000);

test("the same plan for other work says what is different about the work (W22)", () => {
  const b = bench();
  b.act({ type: "level", level: "hands-on" });
  const id = b.act(issue("Trim the oscillator", { description: "Turn the pot." }));
  const send = () =>
    b.act(
      {
        type: "ask",
        id,
        kind: "decide",
        decide: planAsk("Do the work", "Do what the issue says."),
      } as WorkInput,
      asBuilder,
    );
  const go = (request: string) =>
    b.act({ type: "answer", id, request, outcome: "answered", choice: planChoice.go } as WorkInput);
  const seen = (request: string) => {
    const { changes, around } = planChanges(b.state.p, b.request(request)) ?? {};
    return { changes, around };
  };
  go(send());
  b.move(id, { title: "Remove the oscillator", description: "Throw it away." }, asBuilder);
  b.act(issue("Cut the board", { kind: "Subtask", parent: id }));
  const again = send();
  expect(seen(again)).toEqual({
    changes: 0,
    around: [
      "The text of PS-1 has changed since your last answer.",
      "New under it since your last answer: PS-2 “Cut the board”.",
    ],
  });
  // Sent once more for the same work, it is different only when its pictures are.
  b.act({
    type: "answer",
    id,
    request: again,
    outcome: "answered",
    choice: planChoice.no,
    note: "Not now",
  } as WorkInput);
  const last = b.request(send());
  expect(planChanges(b.state.p, last)).toMatchObject({ changes: 0, around: [] });
  const image = { folder: "PS", name: "scope.png", digest: "a".repeat(64) };
  const drawn = { ...last, raise: { ...last.raise, images: [image] } } as unknown as typeof last;
  expect(planChanges(b.state.p, drawn)?.around).toEqual([
    "The pictures have changed since your last answer.",
  ]);
});

test("a plan is held against the one the owner answered last for the same work", () => {
  const b = bench();
  b.act({ type: "level", level: "hands-on" });
  const id = b.act(issue("Trim the oscillator"));
  const send = (question: string, why: string, on = id) =>
    b.act(
      { type: "ask", id: on, kind: "decide", decide: planAsk(question, why) } as WorkInput,
      asBuilder,
    );
  const answer = (request: string, choice: number, note?: string) =>
    b.act({
      type: "answer",
      id: b.request(request).on,
      request,
      outcome: "answered",
      choice,
      ...(note ? { note } : {}),
    } as WorkInput);
  const changed = (request: string) => planChanges(b.state.p, b.request(request));
  const first = send("Swap the op-amp", "Take a TL072.\nSolder it in.");
  // Nothing came before it.
  expect(changed(first)).toBeUndefined();
  answer(first, planChoice.no, "Keep the 741");
  const second = send("Swap the op-amp", "Keep the 741.\nSolder it in.");
  expect(changed(second)).toMatchObject({
    earlier: { id: first },
    changes: 1,
    lines: [
      { mark: "taken", text: "Take a TL072." },
      { mark: "added", text: "Keep the 741." },
      { mark: "same", text: "Solder it in." },
    ],
  });
  expect(changed(second)).not.toHaveProperty("brief");
  // An agent changes the work, so that plan ends unanswered. The owner may never have read it.
  b.move(id, { title: "Trim the slow oscillator" }, asBuilder);
  expect(b.request(second).resolution?.outcome).toBe("ended");
  const third = send("Clean the pots", "Take a TL072.\nSolder it in.");
  const now = changed(third);
  expect(now).toMatchObject({ earlier: { id: first }, brief: "Swap the op-amp", changes: 1 });
  expect(now?.lines.every((line) => line.mark === "same")).toBe(true);
  // A go-ahead is an answer as well, and is the last one from then on.
  answer(third, planChoice.go);
  b.move(id, { title: "Trim it" }, asBuilder);
  const fourth = send("Clean the pots", "Solder it in.");
  expect(changed(fourth)).toMatchObject({ earlier: { id: third }, changes: 1 });
  // The one before it still says what it changed then.
  expect(changed(second)?.earlier.id).toBe(first);
  // Not for other work, nor for a question.
  const other = b.act(issue("Paint it"));
  expect(changed(send("Paint it red", "Two coats", other))).toBeUndefined();
  const question = b.act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: { question: "Red?", options: [{ title: "Yes" }, { title: "No" }], fallback: "No" },
    } as WorkInput,
    asBuilder,
  );
  expect(changed(question)).toBeUndefined();
  expect(requests(b.state.p).size).toBe(6);
  expect(b.item(id) satisfies Item).toMatchObject({ title: "Trim it" });
});
