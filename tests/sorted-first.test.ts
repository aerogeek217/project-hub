import { expect, test, vi } from "vitest";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { feedNow } from "../packages/core/feed";
import { ideaList } from "../packages/core/ideas";
import { inboxCount, inboxRows, inboxView } from "../packages/core/inboxPage";
import { needsByProject, needsYou } from "../packages/core/now";
import { trailOf } from "../packages/core/trail";
import { type TriageCall, triageWords } from "../packages/core/triage";
import {
  answerEntry,
  backEntry,
  decidedRows,
  decidedWords,
  type EntryRow,
  sortedByAgents,
  triageRows,
  unsortedWords,
} from "../packages/core/triagePage";
import { goesBy } from "./fixtures/levels";
import {
  type As,
  another,
  asBuilder,
  asCoordinator,
  bench,
  issue,
  now,
  owner,
  refusal,
  thereWhen,
} from "./fixtures/requirements";
import { said } from "./fixtures/said";
import { TriageDesk } from "./fixtures/triage-desk";

/*
 * Agents' reports and ideas are sorted before the owner sees them (B129, W23, ADR 0066). The
 * rules one by one are in triage.test.ts. Synthetic projects in memory only.
 */
type Level = "hands-on" | "checkpoints" | "delegated";
const levels: Level[] = ["hands-on", "checkpoints", "delegated"];
const at = new Date(2026, 11, 22, 12);

/** Everywhere the owner is told of what waits, with a coordinator connected or not. */
function told(d: TriageDesk, coordinator: boolean | undefined) {
  const { standard } = d.judged;
  const projects = d.projects();
  const there = thereWhen(coordinator);
  const triage = triageRows(projects, { standard: goesBy(standard), there });
  const rows = inboxRows({ projects, now: at.getTime(), standard, triage });
  const needs = needsYou({ projects, triage });
  const byProject = needsByProject(needs);
  return {
    menu: inboxCount(rows),
    inbox: inboxView(rows),
    needs: needs.length,
    projects: [...byProject.values()].reduce((n, m) => n + m, 0),
    ideas: ideaList(projects, []),
    feed: projects.flatMap((p) =>
      feedNow(p, goesBy(standard), there).filter((e) => e.state === "waiting" && e.to === "owner"),
    ).length,
    entries: triage.filter((r): r is EntryRow => r.kind === "entry"),
  };
}
const unsorted = (d: TriageDesk, coordinator: boolean | undefined) =>
  told(d, coordinator).inbox.groups.find((g) => g.id === "unsorted");

/** A project at a level, with a coordinator and another agent that both have full access. */
function hub(level: Level) {
  const b = bench();
  b.act({ type: "level", level });
  const file = (title: string, origin: "report" | "idea", as: As = asBuilder) =>
    b.act(issue(title, {}, { suggest: true, origin }), as);
  const tell = (id: string, call: TriageCall, as: As = asCoordinator) =>
    b.act({ type: "triage", id, note: "Looked at it", ...call } as WorkInput, {
      ...as,
      full: as.agent !== undefined,
    });
  const refused = (id: string, call: TriageCall, as: As) => {
    const before = b.state.p;
    const why = refusal(() => tell(id, call, as)).why;
    expect(b.state.p).toBe(before);
    return why;
  };
  return { ...b, file, tell, refused };
}

test("no idea is lost: each waits for the owner and counts, or is in the one quiet line", () => {
  for (const level of levels)
    for (const coordinator of [true, false, undefined]) {
      const d = new TriageDesk(at);
      d.act({ type: "level", level }, -200);
      const ids = [d.idea("Second voice"), d.idea("Tape echo"), d.bug("Hum"), d.mine("Loose knob")];
      const passed = d.idea("Play in the rain");
      d.decide(passed, { leave: true, note: "It gets wet" });
      const { inbox, entries } = told(d, coordinator);
      const where = `${level}, ${coordinator}`;
      const shown = inbox.groups.flatMap((g) =>
        g.rows.map((r) => [r.itemId, g.id === "unsorted" ? "unsorted" : "counted"] as const),
      );
      expect(new Map(shown).size, where).toBe(entries.length);
      const at1 = new Map(shown);
      for (const id of ids.slice(0, 2)) expect(at1.get(id), where).toBe("unsorted");
      expect(at1.get(ids[2] as string), where).toBe(coordinator ? "unsorted" : "counted");
      expect(at1.get(passed), where).toBe("counted");
      expect(inbox.count, where).toBe(shown.filter(([, w]) => w === "counted").length);
    }
});

test("the quiet line says who sorts them, or that nobody has", () => {
  const d = new TriageDesk(at);
  expect(unsorted(d, true)).toBeUndefined();
  d.idea("Second voice");
  expect(unsorted(d, true)).toMatchObject({
    count: 1,
    says: "1 idea is waiting for your coordinator",
  });
  expect(unsorted(d, false)?.says).toBe("1 idea isn't sorted yet");
  d.idea("Tape echo");
  d.bug("Hum", "", { in: d.other });
  expect(unsorted(d, true)?.says).toBe("2 ideas and 1 bug are waiting for your coordinator");
  // Without a coordinator the report is the owner's, since it may be a real fault.
  expect(unsorted(d, false)?.says).toBe("2 ideas aren't sorted yet");
  expect(told(d, false).menu).toBe(1);
  d.idea("Play in the rain");
  expect(unsorted(d, false)?.says).toBe("3 ideas aren't sorted yet");
  d.bug("Hiss");
  expect(unsorted(d, true)?.says).toBe("3 ideas and 2 bugs are waiting for your coordinator");
  // The choice of a project goes for the line as for the list.
  const rows = inboxRows({
    projects: d.projects(),
    now: at.getTime(),
    triage: triageRows(d.projects(), { standard: goesBy(), there: another }),
  });
  const view = inboxView(rows, { projects: [d.other.p.id] });
  expect(view.groups.map((g) => [g.id, g.says])).toEqual([
    ["unsorted", "1 bug is waiting for your coordinator"],
  ]);
  expect([view.count, view.outside]).toEqual([0, { projects: 0, kind: 0 }]);
  expect(unsortedWords([])).toBeUndefined();
});

test("a coordinator that comes or goes changes whom it waits for, and nothing that was said", () => {
  const d = new TriageDesk(at);
  const [idea, bug] = [d.idea("Second voice"), d.bug("Hum")];
  const waits = (coordinator: boolean) => {
    const rows = told(d, coordinator).entries;
    return [idea, bug].map((id) => rows.find((r) => r.item.id === id)?.waits);
  };
  expect([waits(false), waits(true), waits(false)]).toEqual([
    ["nobody", "owner"],
    ["coordinator", "coordinator"],
    ["nobody", "owner"],
  ]);
  // What it passed on stays with the owner once it is gone, and so does what it dropped.
  d.decide(idea, { leave: true, note: "People ask for it" });
  d.decide(bug, { outcome: "drop", note: "It was the lamp" });
  for (const there of [true, false]) expect(waits(there)).toEqual(["owner", undefined]);
  expect(told(d, false).entries[0]?.passed).toEqual({
    by: "Coordinator",
    why: "People ask for it",
  });
  // The owner answers one that nobody sorted, at any time.
  const second = d.idea("Tape echo");
  d.decide(second, { outcome: "park" }, -5, "");
  expect(waits(false)).toEqual(["owner", undefined]);
  expect(d.item(second).suggestion).toBe("parked");
});

test("every count is of the same things, at every level", () => {
  for (const level of levels)
    for (const coordinator of [true, false]) {
      const d = new TriageDesk(at);
      d.act({ type: "level", level }, -200);
      // No more than three of a project count, since more are one row.
      d.idea("Second voice");
      d.bug("Hum");
      const passed = d.idea("Tape echo");
      d.decide(passed, { leave: true, note: "Two people asked" });
      d.idea("A dial", "", { in: d.other });
      const { menu, needs, projects, feed, ideas, inbox } = told(d, coordinator);
      const n = coordinator ? 1 : 2;
      expect([menu, needs, projects, feed, inbox.count], `${level}, ${coordinator}`).toEqual(
        Array(5).fill(n),
      );
      expect([ideas.waiting, ideas.unsorted]).toEqual([1, 2]);
    }
});

test("nobody puts their own idea to the owner, but a helper's they can, at every level", () => {
  for (const level of levels) {
    const h = hub(level);
    const id = h.file("Second voice", "idea");
    for (const call of [{ leave: true }, { leave: true, outcome: "accept" }] as const)
      expect(h.refused(id, call, asBuilder), level).toBe(triageWords.ownIdea);
    expect(trailOf(h.state.p, id)?.kept).toBeUndefined();
    // With the helper's name it goes, and the owner reads who said that.
    h.tell(id, { leave: true, doneBy: "Scout", note: "Two people asked" }, asBuilder);
    expect(trailOf(h.state.p, id)?.passed).toMatchObject({
      by: { agent: "Builder" },
      why: "It says “Scout” reported it.\n\nTwo people asked",
    });
    // A report goes to the owner by its own agent, or a security problem could get stuck.
    const bug = h.file("The token is in the clear", "report");
    h.tell(bug, { leave: true }, asBuilder);
    expect(trailOf(h.state.p, bug)?.kept?.why).toBe("left");
    // Another agent passes on both.
    const other = h.file("Tape echo", "idea");
    h.tell(other, { leave: true });
    expect(trailOf(h.state.p, other)?.passed?.by.agent).toBe("Coordinator");
  }
});

test("another session of the author is another agent at every level, and so is another name", () => {
  const again: As = { client: "g/second", agent: "Builder" };
  const renamed: As = { client: "g/build", agent: "Builder two" };
  for (const level of levels) {
    const h = hub(level);
    const pass = (as: As) => {
      const id = h.file("Second voice", "idea");
      try {
        h.tell(id, { leave: true }, as);
        return true;
      } catch {
        return false;
      }
    };
    // Whether two sessions are really two agents Hub can't tell (SECURITY, "Triage").
    expect([pass(asBuilder), pass(again), pass(renamed)], level).toEqual([false, true, true]);
  }
});

test("in Checkpoints a merge plans nothing, and accepting stays with the owner", () => {
  const h = hub("checkpoints");
  const target = h.act(issue("Quiet the power supply"));
  const id = h.file("A second voice", "idea");
  const had = h.item(target);
  h.tell(id, { outcome: "merge", into: target });
  // The work is as it was, and what went into it is planned by nobody.
  expect(h.item(target)).toEqual(had);
  expect(h.item(id)).toMatchObject({
    suggestion: "dismissed",
    stage: "To do",
    into: { type: "item", id: target },
  });
  const worker = { kind: "Agent", name: "Coordinator" } as const;
  const tries: WorkInput[] = [
    { type: "claim", id, worker } as WorkInput,
    { type: "accept", id } as WorkInput,
    { type: "triage", id, outcome: "back", note: "I want it" } as WorkInput,
  ];
  for (const action of tries)
    expect(refusal(() => h.act(action, { ...asCoordinator, full: true })).reason).toBeDefined();
  expect(h.item(id).suggestion).toBe("dismissed");
  // It goes into no idea, no epic and nothing that waits or is done, which could be planned later.
  const idea = h.file("Tape echo", "idea");
  const epic = h.act(issue("Sound", { kind: "Epic" }));
  const finished = h.act(issue("Loose knob", { stage: "Done" }));
  const parked = h.act(issue("Purple case", {}, { suggest: "park", origin: "idea" }));
  const other = h.file("Hum", "report");
  for (const into of [idea, epic, finished, parked])
    expect(h.refused(other, { outcome: "merge", into }, asCoordinator)).toBeDefined();
  // What it would accept is put to the owner with that advice, alone or under other work.
  h.tell(other, { outcome: "accept", under: target });
  expect(h.item(other)).toMatchObject({ suggestion: "open", parent: null });
  expect(trailOf(h.state.p, other)?.kept?.why).toBe("left");
  expect(decidedRows([h.state.p], now)).toHaveLength(1);
});

test("in Checkpoints nothing is put away that planned work waits for", () => {
  const h = hub("checkpoints");
  const target = h.act(issue("Quiet the power supply"));
  for (const outcome of ["park", "drop"] as const) {
    const id = h.file("Hum", "report");
    const waits = h.act(issue("Record it", { dependencies: [id] }));
    h.tell(id, { outcome });
    // It is the owner's now, with what the coordinator would do.
    expect(h.item(id).suggestion).toBe("open");
    expect(trailOf(h.state.p, id)).toMatchObject({
      kept: { why: "left" },
      advice: [{ outcome, left: true }],
    });
    // Merged into other work, what waits for it waits for that.
    const other = h.file("Hum again", "report");
    h.move(waits, { dependencies: [other] });
    h.tell(other, { outcome: "merge", into: target });
    expect(h.item(other).suggestion).toBe("dismissed");
  }
});

test("a level that changes while something waits goes for it at once", () => {
  const h = hub("delegated");
  const ids = ["Hum", "Hiss", "Pop"].map((title) => h.file(title, "report")) as [
    string,
    string,
    string,
  ];
  h.act({ type: "level", level: "checkpoints" });
  h.tell(ids[0], { outcome: "park" });
  h.tell(ids[1], { outcome: "accept" });
  expect(ids.map((id) => h.item(id).suggestion)).toEqual(["parked", "open", "open"]);
  expect(trailOf(h.state.p, ids[1])?.kept?.why).toBe("left");
  h.act({ type: "level", level: "hands-on" });
  h.tell(ids[2], { outcome: "park" });
  // Only advice, which leaves it where it waits.
  expect(h.item(ids[2]).suggestion).toBe("open");
  expect(trailOf(h.state.p, ids[2])?.kept).toBeUndefined();
  // What was left to the owner before is theirs in Delegated too.
  h.act({ type: "level", level: "delegated" });
  h.tell(ids[1], { outcome: "accept" });
  expect(h.item(ids[1]).suggestion).toBe("open");
  h.tell(ids[2], { outcome: "accept" });
  expect(h.item(ids[2]).suggestion).toBe("accepted");
});

test("what a coordinator sorted, in a time span, each once and with why", () => {
  const d = new TriageDesk(at);
  const target = d.issue("Quiet the power supply");
  const [merged, parked, dropped, passed, own, advised, late] = [
    d.bug("Hum"),
    d.idea("Second voice"),
    d.idea("Purple case"),
    d.idea("Tape echo"),
    d.bug("My mistake"),
    d.bug("Hiss", "", { in: d.other }),
    d.idea("A dial"),
  ] as [string, string, string, string, string, string, string];
  d.decide(merged, { outcome: "merge", into: target, note: "The same coil" }, -40);
  d.decide(parked, { outcome: "park", note: "Not this winter" }, -39);
  d.decide(dropped, { outcome: "drop", note: "Nobody asks for it" }, -38);
  d.decide(passed, { leave: true, note: "Two people asked" }, -37);
  // What an agent takes back of its own, and what one would only do, is nothing it sorted.
  d.decide(own, { outcome: "drop", note: "It was the lamp" }, -36, "Builder");
  d.other.act({ type: "triage", id: advised, outcome: "park", note: "Hm" }, -35, "Coordinator");
  d.decide(late, { outcome: "drop", note: "Old" }, -5);
  const ms = (minutes: number) => at.getTime() + minutes * 60_000;
  const list = (span: Parameters<typeof sortedByAgents>[1]) =>
    sortedByAgents(d.projects(), span).map((r) => [r.key, r.title, r.words, r.why, r.by]);
  const c = "Coordinator";
  expect(list({ from: ms(-60), to: ms(-10) })).toEqual([
    ["SY-5", "Tape echo", "Left to you", "Two people asked", c],
    ["SY-4", "Purple case", "Dropped", "Nobody asks for it", c],
    ["SY-3", "Second voice", "Kept for later", "Not this winter", c],
    ["SY-2", "Hum", "Merged into SY-1", "The same coil", c],
  ]);
  expect(list({ from: ms(-10) })).toEqual([["SY-7", "A dial", "Dropped", "Old", c]]);
  expect(list({ from: ms(-60), agent: "Builder" })).toEqual([]);
  // Two sessions can have one name, and each has its own.
  const last = { from: ms(-10), agent: c };
  expect(list({ ...last, session: "coordinator" })).toHaveLength(1);
  expect(list({ ...last, session: "another" })).toEqual([]);
  // Put back by the owner it says so, and what went into what stays told.
  const [row] = sortedByAgents(d.projects(), { from: ms(-41), to: ms(-39.5) });
  expect(row).toMatchObject({ what: "merge", into: "SY-1", origin: "report" });
  expect(row).not.toHaveProperty("undone");
  expect(row?.answer).toBe(trailOf(d.p, merged)?.answer?.revision);
  d.decide(merged, { outcome: "back" }, -4, "");
  const [after] = sortedByAgents(d.projects(), { from: ms(-41), to: ms(-39.5) });
  expect(after).toMatchObject({ what: "merge", undone: true });
});

test("what was sorted is looked for once in a project, and only its own dates are read (B131)", () => {
  const d = new TriageDesk(at);
  const target = d.issue("Quiet the power supply");
  d.decide(d.bug("Hum"), { outcome: "merge", into: target, note: "The same coil" }, -40);
  let read = 0;
  const history = new Proxy(d.p.history, {
    get(entries, name) {
      if (typeof name === "string" && /^\d+$/.test(name)) read++;
      return Reflect.get(entries, name);
    },
  });
  const p = { ...d.p, id: "read-once", history };
  const dates = vi.spyOn(Date, "parse");
  try {
    const first = sortedByAgents([p], { from: 0, agent: "Coordinator" });
    expect(first).toHaveLength(1);
    expect(dates.mock.calls.filter(([text]) => text === first[0]?.at)).toHaveLength(1);
    read = 0;
    dates.mockClear();
    expect(sortedByAgents([p], { from: 0, agent: "Coordinator" })).toEqual(first);
    expect(sortedByAgents([p], { from: at.getTime() })).toEqual([]);
    expect([read, dates.mock.calls.length]).toEqual([0, 0]);
    // A new load of the same project isn't read again either, and is the one that it names.
    const again = { ...p };
    expect(sortedByAgents([again], { from: 0 })[0]?.project).toBe(again);
  } finally {
    dates.mockRestore();
  }
});

/* An idea becomes an epic */

/** The owner's page on one project. */
function page(d: TriageDesk) {
  const send = async (input: unknown) => {
    const result = d.work(input);
    return result;
  };
  return { send };
}
const sends = (d: TriageDesk) =>
  ({
    send: async (make: (p: typeof d.p) => { action: WorkInput } | undefined) => {
      const wants = make(d.p);
      if (!wants) return { ok: true, project: d.p };
      const result = await page(d).send({
        projectId: d.p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: d.p.revision,
        ...wants,
      });
      return result.ok
        ? { ok: true, project: d.p }
        : { ok: false, project: d.p, text: result.why ?? result.reason };
    },
  }) as unknown as Parameters<typeof answerEntry>[0];

test("the owner accepts an idea as an epic, and takes it back", async () => {
  const d = new TriageDesk(at);
  const area = d.issue("Sound", { kind: "Epic" });
  const id = d.idea("Second voice", "Two at once", { fields: { parent: area } });
  const key = triageRows([d.p], { standard: goesBy(), there: [] })[0]?.key;
  const was = d.item(id);
  const past = d.p.history.length;
  const sent = await answerEntry(sends(d), d.p, id, { outcome: "accept", kind: "Epic" });
  expect(sent).toMatchObject({ ok: true, text: `Accepted. ${key} is an epic now.` });
  // The same item with its history, at the top, since an epic is an area of its own.
  expect(d.item(id)).toMatchObject({
    id,
    kind: "Epic",
    title: "Second voice",
    description: "Two at once",
    parent: null,
    lane: "Next",
    suggestion: "accepted",
    origin: "idea",
  });
  expect(d.p.history).toHaveLength(past + 1);
  const last = d.p.history.at(-1);
  expect(last?.work).toMatchObject({ type: "triage", triage: { outcome: "accept" } });
  expect(last?.work && "triage" in last.work && last.work.triage).toEqual({ outcome: "accept" });
  expect(decidedWords(d.p, id)?.words).toBe("You accepted this as an epic.");
  expect(last && said(last)).toBe("You accepted this as an epic");
  // Work goes under it like under any other.
  const under = d.issue("Wire the second voice", { parent: id });
  expect(d.item(under).parent).toBe(id);
  d.change(under, { parent: null });
  // Undo makes it the idea it was, where it was.
  const answer = trailOf(d.p, id)?.answer?.revision;
  expect(await backEntry(sends(d), d.p, id, answer)).toMatchObject({ ok: true });
  const { revision: _r, lease: _l, ...idea } = was;
  expect(d.item(id)).toMatchObject(idea);
  // And it can be accepted another way: as an issue, in the lane and under the area they say.
  const issue = { outcome: "accept", kind: "Issue", lane: "Later" } as const;
  await answerEntry(sends(d), d.p, id, { ...issue, under: area });
  expect(d.item(id)).toMatchObject({ kind: "Issue", lane: "Later", parent: area });
  // Where they say what it becomes and name no area, it is in none (B132).
  await backEntry(sends(d), d.p, id, trailOf(d.p, id)?.answer?.revision);
  expect(d.item(id).parent).toBe(area);
  await answerEntry(sends(d), d.p, id, issue);
  expect(d.item(id)).toMatchObject({ kind: "Issue", lane: "Later", parent: null });
});

test("a parked idea can be an epic too, under another one, and in the lane they choose", () => {
  const h = hub("checkpoints");
  const area = h.act(issue("Sound", { kind: "Epic" }));
  const id = h.act(issue("Second voice", {}, { suggest: "park", origin: "idea" }));
  h.act({ type: "triage", id, outcome: "accept", kind: "Epic", under: area, lane: "Later" });
  expect(h.item(id)).toMatchObject({
    kind: "Epic",
    parent: area,
    lane: "Later",
    suggestion: "accepted",
  });
});

test("only an idea nobody has begun on becomes an epic, and only the owner makes it one", () => {
  const h = hub("delegated");
  const work = h.act(issue("Quiet the power supply"));
  const idea = h.file("Second voice", "idea");
  const report = h.file("Hum", "report");
  const epic = { outcome: "accept", kind: "Epic" } as const;
  const no = (id: string, call: object) =>
    refusal(() => h.act({ type: "triage", id, ...call } as WorkInput, owner)).why;
  expect(no(report, epic)).toBe(triageWords.epicIdea);
  expect(no(idea, { ...epic, under: work })).toBe(
    "PS-1 isn't an epic, so no epic can go under it. Name an epic, or none.",
  );
  expect(no(idea, { outcome: "park", kind: "Epic" })).toBe(triageWords.asOnly);
  expect(no(idea, { outcome: "drop", lane: "Now" })).toBe(triageWords.asOnly);
  h.tell(h.file("Hiss", "report"), { outcome: "merge", into: idea }, owner);
  expect(no(idea, epic)).toBe(triageWords.epicHolds);
  // No agent says what it becomes or where it goes, whatever its access.
  const other = h.file("Tape echo", "idea");
  for (const more of [{ kind: "Epic" }, { kind: "Issue" }, { lane: "Now" }] as const)
    for (const as of [asCoordinator, asBuilder])
      expect(h.refused(other, { outcome: "accept", ...more }, as)).toBe(triageWords.ownersKind);
  // Nor is another kind of work ever sent.
  expect(
    workCommand.safeParse({
      projectId: h.state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action: { type: "triage", id: other, outcome: "accept", kind: "Milestone" },
    }).success,
  ).toBe(false);
});
