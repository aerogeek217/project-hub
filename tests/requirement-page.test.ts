import { describe, expect, test } from "vitest";
import { demoProjects } from "../apps/web/fixtures";
import type { WorkInput } from "../packages/contracts/work";
import { ownerRows } from "../packages/core/attention";
import { focus } from "../packages/core/focus";
import { needsYou } from "../packages/core/now";
import { inWork, servedBy } from "../packages/core/project";
import {
  acceptedWords,
  asksSame,
  checkWords,
  compared,
  criterionMet,
  drafted,
  draftFields,
  draftFromNote,
  draftOf,
  draftProblem,
  formWrite,
  hasMoved,
  lastChecked,
  linkedRows,
  linkFinds,
  madeFrom,
  mapsRequirements,
  panelActions,
  proposedDifferences,
  type RequirementDraft,
  reading,
  rebased,
  refusedWords,
  requirementCounts,
  requirementNotes,
  requirementRows,
  standing,
  stateMoved,
  tookOut,
  touched,
  unsavedWords,
  waitingProposals,
} from "../packages/core/requirementPage";
import { asBuilder, asCoordinator, bench, issue, now, texts } from "./fixtures/requirements";

/* What the project page says of requirements (B62). Synthetic projects in memory only. */
type Bench = ReturnType<typeof bench>;
const areas = (b: Bench) => focus(b.state.p, () => 0, now).areas;
const rows = (b: Bench) => requirementRows(b.state.p, areas(b));
const stands = (b: Bench, id: string) => standing(b.state.p, b.view(id));
const day = (at: string) => at.slice(0, 10);
const says = (b: Bench, id: string) => checkWords(b.state.p, b.view(id), day);
/** Work linked to a requirement, and moved on by the owner. */
const work = (b: Bench, title: string, cites: string[], stage?: string) => {
  const id = b.act(issue(title, {}, { cites }));
  if (stage) b.move(id, { stage });
  return id;
};
const note = (b: Bench, title: string, body = "It holds a charge", kind = "Requirement") =>
  b.act({ type: "document", fields: { kind, title, body, source: 1 } } as WorkInput);

describe("where a requirement stands", () => {
  test("a proposal and a change wait for the owner, and so does work that is ready to check", () => {
    const b = bench();
    const asked = b.propose({ title: "Sync to a clock" });
    expect(stands(b, asked)).toEqual({
      text: "Suggested by an agent",
      wait: true,
      state: "waiting",
    });
    const own = b.need("Stay in tune");
    expect(stands(b, own)).toMatchObject({ text: "No issues yet", wait: false });
    const piece = work(b, "Tune the filter", [own]);
    expect(stands(b, own)).toMatchObject({ text: "Not started yet", state: "open" });
    expect(stands(b, own)).not.toHaveProperty("mayCheck");
    const other = work(b, "Tune the oscillator", [own], "Doing");
    expect(stands(b, own)).toMatchObject({ text: "Being worked on", state: "inWork" });
    b.deliver(piece);
    b.move(other, { stage: "Done" });
    // Every piece is Done or has its check open: one check answers all of it.
    expect(stands(b, own)).toMatchObject({ text: "Built, waiting for your check", wait: true });
    expect(stands(b, own).check?.requests.map((r) => r.on)).toEqual([piece]);
    b.propose({ title: "Stay in tune for an hour" }, own);
    expect(stands(b, own)).toMatchObject({ text: "Change suggested", state: "waiting" });
  });

  test("finished work nobody checked says so and waits on nobody, and a technical one has nothing left", () => {
    const b = bench();
    const user = b.need("Stay in tune");
    const technical = b.need("Split the audio code", { for: "technical" });
    work(b, "Tune the filter", [user], "Done");
    work(b, "Split the mixer", [technical], "Done");
    expect(stands(b, user)).toEqual({
      text: "Built, waiting for your check",
      wait: false,
      state: "unchecked",
      mayCheck: true,
    });
    expect(says(b, user)).toEqual([
      "Everything for this is built, but you haven't checked it yet.",
    ]);
    expect(stands(b, technical)).toEqual({
      text: "Built, not checked by you",
      wait: false,
      state: "folded",
      mayCheck: true,
    });
    // The status says it all.
    expect(says(b, technical)).toEqual([]);
    b.verify([user, technical]);
    for (const id of [user, technical]) {
      expect(stands(b, id)).toEqual({ text: "Met", wait: false, state: "folded" });
      expect(says(b, id)).toEqual(["You checked this on 2026-12-22, and it's met."]);
    }
  });

  test("a failed check and reopened work are told with the pieces they are about", () => {
    const b = bench();
    const id = b.need("Stay in tune", { criteria: texts("Cold start", "After an hour") });
    const [one, two] = ["Tune the filter", "Tune the oscillator"].map((t) =>
      work(b, t, [id], "Done"),
    );
    b.verify([{ id, met: false, unmet: [2] }], [], {
      bug: { id: crypto.randomUUID(), title: "It drifts" },
      note: "It drifts",
    });
    expect(stands(b, id)).toMatchObject({ text: "Not met", wait: false });
    expect(says(b, id)).toEqual([
      "You checked this on 2026-12-22, and it wasn't met. Still open: PS-3.",
    ]);
    expect([1, 2].map((n) => criterionMet(b.view(id), n))).toEqual([true, false]);
    // Fixed since: a new state nobody has checked.
    const bug = b.view(id).work.at(-1) ?? "";
    b.move(bug, { stage: "Done" });
    expect(stands(b, id)).toMatchObject({ text: "Built, waiting for your check", wait: false });
    expect(criterionMet(b.view(id), 1)).toBeUndefined();
    b.verify([id]);
    expect([1, 2].map((n) => criterionMet(b.view(id), n))).toEqual([true, true]);
    b.move(one ?? "", { stage: "Doing" });
    b.move(two ?? "", { stage: "Doing" });
    expect(stands(b, id)).toMatchObject({ text: "Reopened", state: "inWork" });
    expect(says(b, id)[0]).toBe(
      "You checked this on 2026-12-22, but PS-1 and PS-2 were reopened after that.",
    );
    expect(criterionMet(b.view(id), 1)).toBeUndefined();
    b.move(two ?? "", { stage: "Done" });
    b.move(one ?? "", { stage: "Done" });
    expect(stands(b, id)).toMatchObject({ text: "Reopened, then built again", mayCheck: true });
    expect(says(b, id)[0]).toMatch(/By now it's all done again\.$/);
  });

  test("one that is put away says so and asks for nothing, even with all its work done", () => {
    const b = bench();
    const id = b.need("Stay in tune");
    work(b, "Tune the filter", [id], "Done");
    b.set(id, "deferred");
    expect(stands(b, id)).toEqual({ text: "Kept for later", wait: false, state: "folded" });
    expect(says(b, id)).toEqual(["Everything for this is built, but you haven't checked it yet."]);
    b.set(id, "dropped");
    expect(stands(b, id)).toEqual({ text: "Dropped", wait: false, state: "folded" });
    expect(says(b, id)).toEqual([]);
  });

  test("the buttons fit the status", () => {
    const b = bench();
    const actions = (id: string) => panelActions(b.state.p, b.view(id));
    expect(actions(b.propose({ title: "Sync" }))).toEqual(["accept", "edit", "drop"]);
    const id = b.need("Stay in tune");
    // Nothing is linked, so it may describe what is there already.
    expect(actions(id)).toEqual(["checked", "edit", "defer", "drop"]);
    const piece = work(b, "Tune the filter", [id]);
    expect(actions(id)).toEqual(["edit", "defer", "drop"]);
    b.move(piece, { stage: "Done" });
    // The check of finished work stands with the sentence that asks for it.
    expect(actions(id)).toEqual(["edit", "defer", "drop"]);
    b.verify([id]);
    expect(actions(id)).toEqual(["edit", "drop"]);
    b.set(id, "deferred");
    expect(actions(id)).toEqual(["restore", "edit", "drop"]);
    b.set(id, "dropped");
    expect(actions(id)).toEqual(["restore"]);
  });
});

test("the demo has requirements to try, beside the question and the check it had", () => {
  const p = demoProjects(now).find((one) => one.id === "keys");
  if (!p) throw Error("No demo");
  const [row, ...rest] = requirementRows(p, focus(p, () => 0, now).areas);
  expect(rest).toEqual([]);
  const said = (chips = row?.open) => chips?.map((c) => [c.view.record.title, c.standing.text]);
  expect(said()).toEqual([
    // Its work has a question for the owner, which Needs you lists.
    ["Scrub the timeline with the knob", "Waiting for your answer"],
    ["Keep the whole key map in one file", "No issues yet"],
  ]);
  expect(said(row?.folded)).toEqual([
    ["Work with no driver to install", "Met"],
    ["Work over Bluetooth", "Kept for later"],
  ]);
  expect(row?.loose).toBe(1);
  expect(requirementCounts(p)).toEqual({
    verified: 1,
    total: 3,
    waiting: 1,
    unchecked: 0,
    inWork: 1,
  });
});

describe("the map", () => {
  test("requirements take the areas' place with the first the owner has, not with a proposal", () => {
    const b = bench();
    const asked = b.propose({ title: "Sync to a clock" });
    expect(mapsRequirements(b.state.p)).toBe(false);
    b.settle(asked, "drop");
    expect(mapsRequirements(b.state.p)).toBe(false);
    const own = b.need("Stay in tune");
    expect(mapsRequirements(b.state.p)).toBe(true);
    // Dropping the last one keeps it where the owner can bring it back.
    b.set(own, "dropped");
    expect(mapsRequirements(b.state.p)).toBe(true);
  });

  test("a row for each area, waiting ones first, the finished and set aside folded", () => {
    const b = bench();
    const [sound, power] = ["Sound", "Power"].map((title) =>
      b.act({ type: "create", fields: { kind: "Epic", title } }),
    );
    const add = (title: string, more: object = {}) => b.need(title, { capability: sound, ...more });
    const accepted = add("Accepted");
    const going = add("In work");
    const verified = add("Verified");
    const dropped = add("Dropped");
    const deferred = add("Deferred");
    const technical = add("Technical", { for: "technical" });
    const unchecked = add("Not checked");
    const waits = add("Waits");
    const loose = b.need("No capability");
    b.act(issue("Going", { parent: sound, stage: "Doing" }, { cites: [going] }));
    for (const id of [verified, technical, unchecked]) work(b, "Finished", [id], "Done");
    b.deliver(work(b, "Sent", [waits]));
    b.verify([verified]);
    b.set(dropped, "dropped");
    b.set(deferred, "deferred");
    const [first, last, ...rest] = rows(b);
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ id: sound, title: "Sound", loose: 0 });
    const ids = (list?: { view: { record: { id: string } } }[]) =>
      list?.map((chip) => chip.view.record.id);
    expect(ids(first?.open)).toEqual([waits, unchecked, going, accepted]);
    expect(ids(first?.folded)).toEqual([verified, technical, deferred, dropped]);
    const counts = { verified: 1, waiting: 1, unchecked: 1, inWork: 1 };
    expect(first?.counts).toEqual({ ...counts, total: 6 });
    // Power has neither requirements nor open work, so it has no row.
    expect(power).toBeTruthy();
    expect(last).toMatchObject({ id: "other", title: "Other" });
    expect(ids(last?.open)).toEqual([loose]);
    expect(requirementCounts(b.state.p)).toEqual({ ...counts, total: 7 });
  });

  test("what the map counts as waiting is what needs the owner, one for one", () => {
    const b = bench();
    const waits = () => {
      const { p } = b.state;
      const rows = ownerRows([p], now);
      const asked = needsYou({ projects: [p], now: now.getTime() }).filter(
        (row) => row.requirement,
      );
      expect(requirementCounts(p).waiting).toBe(rows.length + asked.length);
      return requirementCounts(p).waiting;
    };
    const [one, two, off, gone] = ["Hold", "Sweep", "Glow", "Hum"].map((title) => b.need(title));
    if (!one || !two || !off || !gone) throw Error("No requirements");
    expect(waits()).toBe(0);
    // Finished and not checked needs nobody, so it isn't among them.
    work(b, "Hum less", [gone], "Done");
    expect(waits()).toBe(0);
    expect(requirementCounts(b.state.p).unchecked).toBe(1);
    // One piece that finishes two is one check, and both say so.
    const piece = work(b, "Tune the filter", [one, two]);
    b.deliver(piece);
    expect([one, two].map((id) => stands(b, id).text)).toEqual([
      "Built, waiting for your check",
      "Built, waiting for your check",
    ]);
    expect(waits()).toBe(1);
    // A change to one of them is an answer of its own.
    b.propose({ title: "Hold for an hour" }, one);
    expect(waits()).toBe(2);
    b.propose({ title: "Sync to a clock" });
    expect(waits()).toBe(3);
    // One set aside keeps the change proposed to it, and is no longer folded away.
    b.propose({ title: "Glow in the dark" }, off);
    b.set(off, "deferred");
    expect(stands(b, off)).toEqual({
      text: "Kept for later, change suggested",
      wait: true,
      state: "waiting",
    });
    expect(waits()).toBe(4);
    b.set(off, "dropped");
    expect(waits()).toBe(3);
    // Held work can't be checked, so neither of the two says it is ready.
    b.act({ type: "hold", id: piece, reason: "Waiting for a part" } as WorkInput);
    expect(stands(b, two)).toMatchObject({ wait: false });
    expect(waits()).toBe(2);
  });

  test("a piece that waits by itself counts too, and the requirement says what it waits for", () => {
    const b = bench();
    const strip = () => ownerRows([b.state.p], now).length;
    const waits = () => {
      expect(requirementCounts(b.state.p).waiting).toBe(strip());
      return strip();
    };
    // More pieces than one check holds, so each is asked about by itself.
    const id = b.need("Stay in tune");
    const pieces = Array.from({ length: 11 }, (_, i) => work(b, `Piece ${i + 1}`, [id]));
    for (const piece of pieces) b.deliver(piece);
    expect(stands(b, id)).toMatchObject({ text: "11 issues to check", state: "waiting" });
    expect(waits()).toBe(11);
    // Some of them back in hand: the one still sent waits all the same.
    for (const piece of pieces.slice(1)) b.move(piece, { stage: "Doing" });
    expect(stands(b, id)).toMatchObject({ text: "1 issue to check", wait: true });
    expect(waits()).toBe(1);
    expect(requirementCounts(b.state.p).inWork).toBe(1);
    // Set aside, it still says what its work asks. Dropped, it asks for nothing.
    b.set(id, "deferred");
    expect(stands(b, id)).toMatchObject({
      text: "Kept for later, 1 issue to check",
      state: "waiting",
    });
    expect(waits()).toBe(1);
    b.set(id, "dropped");
    expect(stands(b, id)).toEqual({ text: "Dropped", wait: false, state: "folded" });
    expect(requirementCounts(b.state.p).waiting).toBe(0);
  });

  test("a question on its work, or on an agent's task under that, waits as well", () => {
    const b = bench();
    const id = b.need("Stay in tune");
    const piece = work(b, "Tune the filter", [id]);
    b.act(
      { type: "claim", id: piece, worker: { kind: "Agent", name: "Builder" } } as WorkInput,
      asBuilder,
    );
    const step = { kind: "Subtask", title: "Pick a part", parent: piece };
    const task = b.act({ type: "create", fields: step } as WorkInput, asBuilder);
    const decide = {
      question: "Metal or plastic?",
      options: [{ title: "Metal" }, { title: "Plastic" }],
      fallback: "Plastic",
    };
    const ask = (on: string) =>
      b.act({ type: "ask", id: on, kind: "decide", decide } as WorkInput, asBuilder);
    ask(task);
    expect(stands(b, id)).toMatchObject({ text: "Waiting for your answer", state: "waiting" });
    ask(piece);
    expect(requirementCounts(b.state.p).waiting).toBe(2);
    // A step of the owner's own under linked work, sent by itself.
    const other = b.need("Fold in half");
    const above = work(b, "Hinge the case", [other]);
    const own = { kind: "Subtask", title: "Drill the holes", parent: above };
    b.deliver(b.act({ type: "create", fields: own } as WorkInput));
    expect(stands(b, other)).toMatchObject({ text: "1 issue to check", state: "waiting" });
    expect(requirementCounts(b.state.p).waiting).toBe(3);
    // Another requirement with nothing asked of its work says nothing of it.
    expect(stands(b, b.need("Fold flat"))).toMatchObject({ wait: false });
  });

  test("new work to check on a verified requirement shows, and it stays verified", () => {
    const b = bench();
    const id = b.need("Stay in tune");
    work(b, "Tune the filter", [id], "Done");
    b.verify([id]);
    b.deliver(work(b, "Tune it finer", [id]));
    expect(stands(b, id)).toMatchObject({ text: "Met, 1 issue to check", state: "waiting" });
    expect(requirementCounts(b.state.p)).toMatchObject({ verified: 1, waiting: 1 });
  });

  test("a proposed change takes a requirement out of no other number", () => {
    const b = bench();
    const [done, going, met] = ["Hold", "Sweep", "Glow"].map((title) => b.need(title));
    if (!done || !going || !met) throw Error("No requirements");
    work(b, "Finished", [done, met], "Done");
    work(b, "Going", [going], "Doing");
    b.verify([met]);
    const counts = { verified: 1, total: 3, unchecked: 1, inWork: 1 };
    expect(requirementCounts(b.state.p)).toEqual({ ...counts, waiting: 0 });
    for (const id of [done, going, met]) b.propose({ title: "Better" }, id);
    expect(requirementCounts(b.state.p)).toEqual({ ...counts, waiting: 3 });
  });

  test("open work without a requirement is counted once, with what is under it", () => {
    const b = bench();
    const sound = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const id = b.need("Stay in tune");
    const gone = b.need("Glow in the dark");
    const linked = b.act(issue("Linked", { parent: sound }, { cites: [id] }));
    const above = b.act(issue("Above a linked one", { parent: sound }));
    const sub = { kind: "Subtask", title: "Under", parent: above };
    b.act({ type: "create", fields: sub, cites: [id] } as WorkInput);
    b.act(issue("Only for a dropped one", { parent: sound }, { cites: [gone] }));
    const plain = b.act(issue("Serves none", { parent: sound }));
    b.act({ type: "create", fields: { ...sub, title: "Part", parent: plain } } as WorkInput);
    b.act(issue("Planned for later", { parent: sound, lane: "Later" }));
    b.act(issue("An idea", { parent: sound }, { suggest: "park" }));
    b.act(issue("Finished", { parent: sound, stage: "Done" }));
    b.set(gone, "dropped");
    const row = () => rows(b).find((r) => r.id === sound);
    expect(row()?.loose).toBe(3);
    // A row can have only such work, and opens the area as it is today.
    expect(row()).toMatchObject({ open: [], folded: [] });
    expect(row()?.area?.epic?.id).toBe(sound);
    b.act({ type: "cite", id: linked, remove: [id] });
    expect(row()?.loose).toBe(4);
  });

  test("a capability that moved under another belongs to that one's row", () => {
    const b = bench();
    const [sound, filter] = ["Sound", "Filter"].map((title) =>
      b.act({ type: "create", fields: { kind: "Epic", title } }),
    );
    b.need("Sweep without clicks", { capability: filter });
    b.move(filter ?? "", { parent: sound });
    expect(rows(b).map((r) => [r.id, r.open.length])).toEqual([[sound, 1]]);
  });
});

describe("work and requirements", () => {
  test("linked work shows its stage, and who brought it until the owner keeps it", () => {
    const b = bench();
    const id = b.need("Stay in tune");
    const mine = work(b, "Tune the filter", [id]);
    const theirs = b.act(issue("Tune the oscillator"));
    b.cite(theirs, [id], asCoordinator);
    const found = b.act(issue("Drifts when cold", {}, { cites: [id], suggest: true }), asBuilder);
    const list = () =>
      linkedRows(b.state.p, b.view(id)).map((r) => [r.item.id, r.text, r.wait, r.by]);
    expect(list()).toEqual([
      [mine, "To do", false, undefined],
      [theirs, "To do", false, { did: "Linked", agent: "Coordinator" }],
      [found, "Not sorted yet", false, undefined],
    ]);
    b.cite(theirs, [id]);
    expect(list()[1]).toEqual([theirs, "To do", false, undefined]);
    b.deliver(mine);
    expect(list()[0]).toEqual([mine, "Waiting for you", true, undefined]);
    // The owner's own piece, taken out of Done by an agent.
    b.move(theirs, { stage: "Done" });
    b.move(theirs, { stage: "To do" }, asCoordinator);
    expect(list()[1]?.[3]).toEqual({ did: "Reopened", agent: "Coordinator" });
  });

  test("the link box finds the owner's open work by key or words, and not what is linked or an agent's", () => {
    const b = bench();
    const id = b.need("Stay in tune");
    const linked = work(b, "Tune the case", [id]);
    const done = b.act(issue("Tune the strings", { stage: "Done" }));
    const open = b.act(issue("Tune the filter"));
    const idea = b.act(issue("Tune the lamp", {}, { suggest: true }), asBuilder);
    b.act({ type: "claim", id: open, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    const step = { kind: "Subtask", title: "Tune a step", parent: open };
    const task = b.act({ type: "create", fields: step } as WorkInput, asBuilder);
    const finds = (query: string) => linkFinds(b.state.p, b.view(id), query).map((i) => i.id);
    expect(finds("tune")).toEqual([open, done]);
    for (const hidden of [linked, idea, task]) expect(finds("tune")).not.toContain(hidden);
    expect(finds("FILTER tune")).toEqual([open]);
    expect(finds("  ")).toEqual([]);
    // PS-2 is in PS-20 as well: the key typed whole comes first, done or not.
    for (let i = 0; i < 16; i++) b.act(issue(`More ${i}`));
    expect(finds("ps-2")[0]).toBe(done);
    expect(finds("ps-2").length).toBeGreaterThan(1);
    expect(finds("ps")).toHaveLength(6);
  });

  test("work in progress names the requirements it serves, but for dropped ones", () => {
    const b = bench();
    const [kept, gone] = [b.need("Stay in tune", { ref: "H33" }), b.need("Glow in the dark")];
    const id = work(b, "Tune the filter", [kept, gone], "Doing");
    b.set(gone, "dropped");
    expect(servedBy(b.state.p, b.item(id)).map((v) => v.record.id)).toEqual([kept]);
    const [row] = inWork(b.state.p, areas(b), now.getTime());
    expect(row).toMatchObject({ key: "PS-1", serves: ["H33"] });
  });
});

describe("what agents propose", () => {
  const start = (more: object = {}) => {
    const b = bench();
    const sound = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const id = b.need("Stay in tune", {
      statement: "It holds its pitch.",
      criteria: texts("Cold start", "After an hour", "In the sun"),
      ...more,
    });
    return { b, sound, id };
  };

  test("every difference shows, with what a removal takes out and what each kind changes", () => {
    const { b, sound, id } = start();
    b.propose(
      {
        title: "Stay in tune all day",
        statement: null,
        criteria: [{ n: 1 }, { n: 2, text: "After a day" }, { text: "On battery" }],
        for: "technical",
        capability: sound,
      },
      id,
    );
    expect(proposedDifferences(b.state.p, b.view(id))).toEqual([
      { part: "title", label: "Title", now: "Stay in tune", next: "Stay in tune all day" },
      { part: "statement", label: "What it has to do", now: "It holds its pitch." },
      { part: "criterion", label: "Criterion 2", now: "After an hour", next: "After a day" },
      { part: "criterion", label: "Criterion 3", now: "In the sun" },
      { part: "criterion", label: "New criterion", next: "On battery" },
      {
        part: "for",
        label: "Kind",
        now: "User. Only you can say that this requirement is met.",
        next: "Technical. An agent can finish this without asking you.",
      },
      { part: "capability", label: "Epic", now: "None", next: "Sound" },
    ]);
  });

  test("what the owner changed since comes first, and is said", () => {
    const { b, id } = start();
    b.propose({ title: "Stay in tune all day", criteria: [{ n: 1 }, { n: 2 }] }, id);
    b.change(id, { criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: "In full sun" }] });
    const list = proposedDifferences(b.state.p, b.view(id));
    expect(list.map((d) => [d.label, d.now, d.next, d.yours])).toEqual([
      ["Criterion 3", "In full sun", undefined, true],
      ["Title", "Stay in tune", "Stay in tune all day", undefined],
    ]);
  });

  test("a change the owner has made themselves would change nothing, so only Keep is left", () => {
    const { b, id } = start();
    b.propose({ title: "Stay in tune all day" }, id);
    b.change(id, { title: "Stay in tune all day" });
    const [one] = waitingProposals(b.state.p);
    expect(one).toMatchObject({ key: "PS-R1", changes: [] });
    b.settle(id, "keep");
    expect(waitingProposals(b.state.p)).toEqual([]);
  });

  test("proposals wait oldest first, and a new one has no differences to show", () => {
    const { b, id } = start();
    const [first] = [b.propose({ title: "Sync to a clock" })];
    b.propose({ title: "Stay in tune all day" }, id);
    expect(waitingProposals(b.state.p).map((w) => [w.view.record.id, w.changes?.length])).toEqual([
      [first, undefined],
      [id, 1],
    ]);
  });

  test("accepting says at once when all the work is already done, and by whom it wasn't checked", () => {
    const { b } = start();
    const [plain, done, ready, technical] = [
      b.propose({ title: "Plain" }),
      b.propose({ title: "Done" }),
      b.propose({ title: "Ready" }),
      b.propose({ title: "Technical", for: "technical" }),
    ];
    work(b, "Finished", [done, technical], "Done");
    b.deliver(work(b, "Sent", [ready]));
    const accept = (id: string) => {
      b.settle(id, "accept");
      return acceptedWords(b.state.p, id);
    };
    expect(accept(plain)).toEqual({ text: "PS-R2 is accepted.", wait: false });
    expect(accept(done)).toEqual({
      text: "PS-R3 is accepted. Everything for it is built already, but you haven't checked it yet.",
      wait: false,
    });
    expect(accept(ready)).toEqual({
      text: "PS-R4 is accepted. Everything for it is built, so you can check it now.",
      wait: true,
    });
    expect(accept(technical)).toEqual({
      text: "PS-R5 is accepted. Everything for it is built already, without your check.",
      wait: false,
    });
    // A change ends the check of the text before it, so the same is said.
    b.verify([done]);
    b.propose({ title: "Done twice" }, done);
    b.settle(done, "accept");
    expect(acceptedWords(b.state.p, done, "changed")).toEqual({
      text: "The change to PS-R3 is accepted. Everything for it is built already, but you haven't checked it yet.",
      wait: false,
    });
  });
});

describe("the form", () => {
  const read = () => {
    const b = bench();
    const id = b.need("Stay in tune", {
      statement: "It holds its pitch.",
      criteria: texts("Cold start", "After an hour", "In the sun"),
      ref: "H33",
    });
    return { b, id, record: b.record(id), draft: draftOf(b.record(id)) };
  };
  const box = (text: string, n?: number) => ({ id: `box-${text}`, ...(n ? { n } : {}), text });

  test("only what the owner changed is sent, and an emptied box takes a criterion out", () => {
    const { b, id, record, draft } = read();
    expect(draftFields(draft, record)).toBeUndefined();
    // Text that is stored the same is no change.
    expect(draftFields({ ...draft, title: "  Stay in  tune " }, record)).toBeUndefined();
    const [one, two, three] = draft.criteria;
    if (!one || !two || !three) throw Error("No criteria");
    const next: RequirementDraft = {
      ...draft,
      statement: " ",
      ref: "",
      criteria: [one, { ...two, text: " " }, { ...three, text: "In full sun" }, box("On battery")],
    };
    const fields = draftFields(next, record);
    expect(fields).toEqual({
      statement: null,
      ref: null,
      criteria: [{ n: 1 }, { n: 3, text: "In full sun" }, { text: "On battery" }],
    });
    b.change(id, fields ?? {});
    expect(b.record(id)).toMatchObject({
      title: "Stay in tune",
      criteria: [
        { n: 1, text: "Cold start" },
        { n: 3, text: "In full sun" },
        { n: 4, text: "On battery" },
      ],
    });
    expect(b.record(id)).not.toHaveProperty("statement");
  });

  test("a new requirement is written whole, without its empty boxes", () => {
    const b = bench();
    const draft = {
      ...draftOf(),
      title: "Sync\u200b to a clock",
      criteria: [box(""), box("In time")],
    };
    const fields = draftFields(draft);
    // The hidden character that came along with a paste is dropped, not refused.
    expect(fields).toEqual({ title: "Sync to a clock", criteria: [{ text: "In time" }] });
    const id = b.act({ type: "requirement", fields } as WorkInput);
    expect(b.record(id)).toMatchObject({ for: "user", capability: null, title: "Sync to a clock" });
  });

  test("what Hub can't keep is said before it is sent, with its place", () => {
    const { draft } = read();
    const problem = (patch: Partial<RequirementDraft>) => draftProblem({ ...draft, ...patch });
    expect(problem({})).toBeUndefined();
    expect(problem({ title: " \u200b " })).toEqual({ part: "title", text: "Give it a title." });
    expect(problem({ title: "x".repeat(161) })?.text).toBe(
      "This has 161 characters, and 160 is the most.",
    );
    expect(problem({ statement: "x".repeat(4001) })).toEqual({
      part: "statement",
      text: "This has 4,001 characters, and 4,000 is the most.",
    });
    expect(problem({ criteria: [box("fine"), box("y".repeat(1001))] })).toMatchObject({
      part: "criteria",
      id: `box-${"y".repeat(1001)}`,
    });
    const many = Array.from({ length: 21 }, (_, i) => box(`Criterion ${i}`));
    expect(problem({ criteria: many })?.text).toBe(
      "A requirement can have up to 20 criteria, and this has 21.",
    );
    expect(problem({ criteria: [...many.slice(1), box(" ")] })).toBeUndefined();
    for (const ref of ["R3", "PS-R3", "a b", "x".repeat(17)])
      expect(problem({ ref })?.part).toBe("ref");
    expect(problem({ ref: " H33.1 " })).toBeUndefined();
  });

  test("the wording question is asked only when a check would be lost and nothing is new", () => {
    const { b, id, draft } = read();
    const asks = (patch: Partial<RequirementDraft>) =>
      asksSame(b.view(id), drafted({ ...draft, ...patch }, b.record(id)));
    expect(asks({ title: "Hold the pitch" })).toBe(false);
    b.verify([id]);
    expect(asks({ title: "Hold the pitch" })).toBe(true);
    expect(asks({})).toBe(false);
    expect(asks({ for: "technical" })).toBe(false);
    expect(asks({ criteria: [...draft.criteria, box("On battery")] })).toBe(false);
    expect(asks({ criteria: draft.criteria.slice(1) })).toBe(true);
  });

  test("text that moved while the form was open: what was typed stays, the rest reads as it does now", () => {
    const { b, id, record, draft } = read();
    const [one, two, three] = draft.criteria;
    if (!one || !two || !three) throw Error("No criteria");
    const typed: RequirementDraft = {
      ...draft,
      title: "Hold the pitch",
      criteria: [one, { ...two, text: "After a day" }, { ...three, text: "In a car" }, box("Mine")],
    };
    b.change(id, {
      title: "Stay in tune for good",
      statement: "It never drifts.",
      criteria: [{ n: 1, text: "From cold" }, { n: 2 }, { text: "On battery" }],
    });
    const after = b.record(id);
    const next = rebased(typed, record, after);
    expect(next).toMatchObject({ title: "Hold the pitch", statement: "It never drifts." });
    expect(next.criteria.map((c) => [c.n, c.text])).toEqual([
      [1, "From cold"],
      [2, "After a day"],
      [4, "On battery"],
      // Taken out meanwhile, so what the owner wrote there is a new one, and those come last.
      [undefined, "In a car"],
      [undefined, "Mine"],
    ]);
    // It can be saved as the form shows it, and its numbers still count up.
    b.change(id, draftFields(next, after) ?? {});
    expect(b.record(id).criteria.map((c) => c.text)).toEqual(next.criteria.map((c) => c.text));
    expect(b.record(id).criteria.map((c) => c.n)).toEqual([1, 2, 4, 5, 6]);
    // Boxes left alone go with what was taken out, and one the owner took out stays out.
    const left = rebased({ ...draft, criteria: [two, three] }, record, after);
    expect(left.criteria.map((c) => c.n)).toEqual([2, 4]);
  });

  test("a criterion taken out keeps its place in the form until it is saved, so it can come back", () => {
    const { b, id, record, draft } = read();
    const [one, two, three] = draft.criteria;
    if (!one || !two || !three) throw Error("No criteria");
    const out = { ...two, out: true as const };
    const less: RequirementDraft = { ...draft, criteria: [one, out, three] };
    expect(draftFields(less, record)).toEqual({ criteria: [{ n: 1 }, { n: 3 }] });
    expect(touched(less, draft)).toBe(true);
    expect(drafted(less, record).criteria.map((c) => c.n)).toEqual([1, 3]);
    // What is wrong with it is no trouble while it is out.
    const long = { ...out, text: "x".repeat(1001) };
    expect(draftProblem({ ...draft, criteria: [one, long, three] })).toBeUndefined();
    // Text that moves meanwhile leaves it out, and it comes back as it reads by then.
    b.change(id, { criteria: [{ n: 1 }, { n: 2, text: "After a day" }] });
    const after = b.record(id);
    const moved = rebased(less, record, after);
    expect(moved.criteria).toMatchObject([{ n: 1 }, { n: 2, text: "After a day", out: true }]);
    expect(draftFields(moved, after)).toEqual({ criteria: [{ n: 1 }] });
    // Taken out by both, it is gone.
    b.change(id, { criteria: [{ n: 1 }] });
    expect(rebased(less, record, b.record(id)).criteria.map((c) => c.n)).toEqual([1]);
    expect(rebased({ ...draft, criteria: [long] }, record, b.record(id)).criteria).toEqual([]);
  });

  test("a criterion that is only proposed never passes for one the owner writes meanwhile", () => {
    for (const taken of [false, true]) {
      const { b, id } = read();
      const list = [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "On battery" }];
      b.propose({ title: "Stay in tune all day", criteria: list }, id);
      const asked = b.view(id).proposal?.revision;
      const was = reading(b.view(id), asked);
      const opened = draftOf(was);
      const last = opened.criteria.at(-1);
      if (!last) throw Error("No criterion");
      // It has no number yet: the next one written takes that.
      expect(last).toEqual({ id: `p${asked}-1`, text: "On battery" });
      const mine = taken ? { ...last, out: true as const } : { ...last, text: "On a flat battery" };
      const typed = { ...opened, criteria: [...opened.criteria.slice(0, -1), mine] };
      // The owner adds one of their own to the requirement itself, and it becomes the fourth.
      b.change(id, { criteria: [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "In the rain" }] });
      const now = reading(b.view(id), asked);
      expect(compared(b.state.p, was, now)).toEqual([
        { part: "criterion", label: "New criterion", next: "In the rain" },
      ]);
      const next = rebased(typed, was, now);
      expect(next.criteria.map((c) => [c.n, c.text, c.out])).toEqual([
        [1, "Cold start", undefined],
        [2, "After an hour", undefined],
        [3, "In the sun", undefined],
        [4, "In the rain", undefined],
        [undefined, mine.text, taken || undefined],
      ]);
      const write = formWrite(b.state.p, { draft: next, of: id, asked });
      if (!write) throw Error("Nothing to write");
      b.act(write.action);
      expect(b.record(id).criteria.slice(3)).toEqual([
        { n: 4, text: "In the rain" },
        ...(taken ? [] : [{ n: 5, text: "On a flat battery" }]),
      ]);
    }
  });

  test("a change accepted meanwhile shows no difference, and what was typed stays a criterion", () => {
    const { b, id } = read();
    b.propose({ criteria: [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "On battery" }] }, id);
    const asked = b.view(id).proposal?.revision;
    const was = reading(b.view(id), asked);
    const typed = draftOf(was);
    b.settle(id, "accept");
    const now = reading(b.view(id), asked);
    expect(compared(b.state.p, was, now)).toEqual([]);
    expect(stateMoved("H33", was, now)).toBe(
      "The change to H33 was answered while you had it open.",
    );
    // Left alone it is the stored one now, and there is nothing to save.
    const next = rebased(typed, was, now);
    expect(next.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4]);
    expect(formWrite(b.state.p, { draft: next, of: id, asked })).toBeUndefined();
  });

  test("a proposed criterion the owner took out or rewrote stays so once the change is accepted elsewhere", () => {
    for (const how of ["out", "rewritten", "both", "kept"] as const) {
      const { b, id } = read();
      const list = [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "On battery" }, { text: "In the cold" }];
      b.propose({ criteria: list }, id);
      const asked = b.view(id).proposal?.revision;
      const was = reading(b.view(id), asked);
      const opened = draftOf(was);
      const typed = {
        ...opened,
        criteria: opened.criteria.map((c) => {
          if (c.n) return c;
          if (how === "both" || c.text === "On battery")
            return how === "rewritten" ? { ...c, text: "On a flat battery" } : { ...c, out: true };
          return c;
        }) as RequirementDraft["criteria"],
      };
      b.settle(id, how === "kept" ? "keep" : "accept");
      const now = reading(b.view(id), asked);
      // The form says what became of what was taken out, and leaves it out all the same.
      const is = (which: string) =>
        `${which}, which you took out here, ${how === "both" ? "are" : "is"} in H33 now. `;
      expect(tookOut("H33", typed, was, now)).toBe(
        {
          out: `${is("Criterion 4")}It stays taken out in this form, so saving removes it.`,
          both: `${is("Criteria 4 and 5")}They stay taken out in this form, so saving removes them.`,
          rewritten: undefined,
          kept: undefined,
        }[how],
      );
      const next = rebased(typed, was, now);
      const write = formWrite(b.state.p, { draft: next, of: id, asked });
      if (write) b.act(write.action);
      expect(
        b
          .record(id)
          .criteria.map((c) => `${c.n} ${c.text}`)
          .slice(3),
      ).toEqual(
        {
          out: ["5 In the cold"],
          both: [],
          rewritten: ["4 On a flat battery", "5 In the cold"],
          // What was proposed and not taken out was the agent's, and the owner left it alone.
          kept: [],
        }[how],
      );
    }
  });

  test("a new requirement accepted elsewhere has the criteria the owner took out, and the form says so", () => {
    const { b } = read();
    const id = b.propose({ title: "Sync to a clock", criteria: texts("Starts", "Stops") });
    const was = reading(b.view(id), b.view(id).proposal?.revision);
    const draft = draftOf(was);
    draft.criteria = draft.criteria.map((c) => (c.n === 2 ? { ...c, out: true } : c));
    expect(tookOut("H34", draft, was, was)).toBeUndefined();
    b.settle(id, "accept");
    expect(tookOut("H34", draft, was, reading(b.view(id)))).toMatch(/^Criterion 2, which you/);
    // Nothing is said of one the owner took out of their own text.
    const own = reading(b.view(id));
    b.change(id, { title: "Follow a clock" });
    expect(tookOut("H34", draft, own, reading(b.view(id)))).toBeUndefined();
  });

  test("text stored with odd spaces or line ends is no change until the owner changes it", () => {
    const { b } = read();
    const sound = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const id = b.need("Stay  in tune", {
      statement: "It holds  its pitch.\r\nAlways.",
      criteria: texts("Cold\r\nstart", "After an hour"),
    });
    b.verify([id]);
    const opened = draftOf(b.record(id));
    const save = (draft: RequirementDraft) => {
      const write = formWrite(b.state.p, { draft, of: id });
      if (write) b.act(write.action);
      return write?.action;
    };
    expect(save(opened)).toBeUndefined();
    expect(save({ ...opened, capability: sound })).toEqual({
      type: "requirement",
      id,
      fields: { capability: sound },
    });
    expect(b.status(id)).toBe("verified");
    expect(asksSame(b.view(id), drafted(opened, b.record(id)))).toBe(false);
    // A box in the form gives back its text with plain line ends, which is no change either.
    const [one, two] = opened.criteria;
    if (!one || !two) throw Error("No criteria");
    const criteria = [
      { ...one, text: "Cold\nstart" },
      { ...two, text: "After a day" },
    ];
    expect(save({ ...opened, capability: sound, criteria })).toMatchObject({
      fields: { criteria: [{ n: 1 }, { n: 2, text: "After a day" }] },
    });
    expect(b.record(id).criteria[0]?.text).toBe("Cold\r\nstart");
    expect(b.status(id)).not.toBe("verified");
  });

  test("a form on a requirement that was dropped, deferred, brought back or accepted says so", () => {
    const { b, id } = read();
    const moved = (write: () => unknown, asked?: number) => {
      const was = reading(b.view(id), asked);
      write();
      const now = reading(b.view(id), asked);
      const said = stateMoved("H33", was, now);
      expect(hasMoved(b.state.p, was, now)).toBe(true);
      return said;
    };
    expect(moved(() => b.set(id, "deferred"))).toBe(
      "H33 was kept for later while you had it open.",
    );
    expect(moved(() => b.set(id, "dropped"))).toBe("H33 was dropped while you had it open.");
    expect(moved(() => b.set(id, "accepted"))).toBe("H33 was brought back while you had it open.");
    // Only the text: the form shows what of it changed.
    expect(moved(() => b.change(id, { title: "Hold the pitch" }))).toBeUndefined();
    b.propose({ title: "Hold it all day" }, id);
    const asked = b.view(id).proposal?.revision;
    expect(moved(() => b.settle(id, "keep"), asked)).toMatch(/^The change to H33 was answered/);
    // The next change is another one, and the form never accepts it unread.
    b.propose({ title: "Hold it all night" }, id);
    expect(reading(b.view(id), asked)).toEqual(b.record(id));
    const draft = { ...draftOf(b.record(id)), title: "Mine" };
    expect(formWrite(b.state.p, { draft, of: id, asked })?.action.type).toBe("requirement");
    const own = b.propose({ title: "Sync to a clock" });
    const was = reading(b.view(own), b.view(own).proposal?.revision);
    b.settle(own, "accept");
    expect(stateMoved("H34", was, reading(b.view(own)))).toBe(
      "H34 was accepted while you had it open.",
    );
    // An entry that leaves all of it as it was is nothing to read again.
    const before = reading(b.view(id));
    b.act(issue("Something else"));
    expect(hasMoved(b.state.p, before, reading(b.view(id)))).toBe(false);
  });

  test("the owner's latest check is known by its revision, met or not", () => {
    const { b, id } = read();
    const latest = () => lastChecked(b.state.p, id);
    expect(latest()).toBe(0);
    work(b, "Tune the filter", [id], "Done");
    b.verify([{ id, met: false, unmet: [2] }], [], {
      bug: { id: crypto.randomUUID(), title: "It drifts" },
      note: "It drifts",
    });
    const failed = latest();
    expect(failed).toBeGreaterThan(0);
    b.verify([b.need("Fold flat")]);
    b.change(id, { title: "Hold the pitch" });
    expect(latest()).toBe(failed);
    for (const one of b.view(id).work) b.move(one, { stage: "Done" });
    b.verify([id]);
    expect(latest()).toBe(b.state.p.revision);
  });

  test("a refusal speaks of areas, as the page does", () => {
    const b = bench();
    const sound = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const above = b.act({ type: "create", fields: { kind: "Epic", title: "Machine" } });
    const id = b.propose({ title: "Sync to a clock", capability: sound });
    b.move(sound, { parent: above });
    let why = "";
    try {
      b.settle(id, "accept");
    } catch (e) {
      why = (e as { why?: string }).why ?? "";
    }
    expect(why).toMatch(/capability/);
    expect(refusedWords(why)).toBe(
      "That epic isn't at the top level of this project any more. Choose another one.",
    );
    expect(refusedWords("H33 is already the ID of another requirement here.")).toMatch(/^H33 is/);
  });

  test("a proposal is edited as it would read, and only the owner's own changes go with the accept", () => {
    const { b, id } = read();
    b.propose({ title: "Stay in tune all day", criteria: [{ n: 1 }, { n: 2 }] }, id);
    const base = reading(b.view(id), b.view(id).proposal?.revision);
    const draft = draftOf(base);
    expect(draft).toMatchObject({ title: "Stay in tune all day" });
    expect(draft.criteria.map((c) => c.n)).toEqual([1, 2]);
    expect(draftFields(draft, base)).toBeUndefined();
    const fields = draftFields({ ...draft, statement: "It holds." }, base);
    expect(fields).toEqual({ statement: "It holds." });
    b.settle(id, "accept", { fields });
    expect(b.record(id)).toMatchObject({ title: "Stay in tune all day", statement: "It holds." });
    // The own ID isn't part of a proposal, and stands.
    expect(b.record(id).ref).toBe("H33");
    expect(compared(b.state.p, base, b.record(id)).map((d) => d.label)).toEqual([
      "What it has to do",
    ]);
  });

  test("the form knows whether the owner has typed anything", () => {
    const { draft } = read();
    expect(touched(draft, draft)).toBe(false);
    expect(touched({ ...draft, criteria: [...draft.criteria, box("")] }, draft)).toBe(false);
    expect(touched({ ...draft, title: "Hold" }, draft)).toBe(true);
    expect(touched({ ...draft, criteria: draft.criteria.slice(1) }, draft)).toBe(true);
  });
});

test("a save that failed out of sight names its requirement and says what is kept", () => {
  const b = bench();
  const view = b.view(b.need("Stay in tune"));
  const words = (form: object) =>
    Object.values(unsavedWords(b.state.p, { title: "", typed: true, unsure: false, ...form }));
  expect(words({ view })).toEqual(["PS-R1", "Nothing was saved. What you typed is kept."]);
  // Nothing was typed over a proposal, so nothing is said to be kept.
  expect(words({ view, typed: false })).toEqual(["PS-R1", "Nothing was saved."]);
  // A new one has no key yet. Its title may come from a note, so it stands apart from Hub's words.
  expect(words({ title: "Fit in a “coat” pocket", unsure: true })).toEqual([
    'New requirement “Fit in a "coat" pocket”',
    "Hub couldn't confirm that this was saved. What you typed is kept.",
  ]);
});

describe("notes marked Requirement", () => {
  test("one leaves the list when a requirement names it, and never changes", () => {
    const b = bench();
    const [first, second] = [note(b, "Battery"), note(b, "Tuning")];
    note(b, "Case size", "Small", "Design");
    expect(requirementNotes(b.state.p).map((n) => n.id)).toEqual([first, second]);
    const from = { type: "document" as const, id: first };
    const id = b.act({ type: "requirement", fields: { title: "Last a day" }, from });
    const again = b.act({ type: "requirement", fields: { title: "Charge in an hour" }, from });
    expect(requirementNotes(b.state.p).map((n) => n.id)).toEqual([second]);
    // One note can hold several, and keeps them when they are dropped.
    b.set(again, "dropped");
    expect(madeFrom(b.state.p, first).map((v) => v.record.id)).toEqual([id, again]);
    const kept = b.state.p.history.flatMap((e) =>
      e.work?.type === "document" && e.work.document.id === first ? [e.work.document] : [],
    );
    expect(kept).toHaveLength(1);
  });

  test("the form takes a note's one list as criteria, and leaves anything else as text", () => {
    const filled = (body: string) => {
      const { title, statement, criteria } = draftFromNote({ title: "Battery", body });
      return { title, statement, criteria: criteria.map((c) => c.text) };
    };
    expect(
      filled("It lasts a day.\n\n- Eight hours of play\n- [ ] A week idle,\n  switched off\n"),
    ).toEqual({
      title: "Battery",
      statement: "It lasts a day.",
      criteria: ["Eight hours of play", "A week idle,\nswitched off"],
    });
    expect(filled("1. One\n2) Two").criteria).toEqual(["One", "Two"]);
    const two = "Do:\n- One\n\nDon't:\n- Two";
    expect(filled(two)).toEqual({ title: "Battery", statement: two, criteria: [] });
    const long = Array.from({ length: 21 }, (_, i) => `- Item ${i}`).join("\n");
    expect(filled(long)).toMatchObject({ statement: long, criteria: [] });
    const wordy = `- ${"x".repeat(1001)}`;
    expect(filled(wordy)).toMatchObject({ statement: wordy, criteria: [] });
    // A long note is all there, and the form says it is too long to save.
    const all = "word ".repeat(1000).trim();
    expect(draftProblem(draftFromNote({ title: "Battery", body: all }))?.part).toBe("statement");
  });
});
