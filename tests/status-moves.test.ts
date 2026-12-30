import { describe, expect, test } from "vitest";
import { type Definition, defaults } from "../packages/contracts/preferences";
import { changeMany, fitsOf } from "../packages/core/issueChanges";
import { owner } from "../packages/core/issuePanel";
import { startIssue, undoStart } from "../packages/core/issuesBoard";
import { doneAsks, moveSeveral, statusMoves } from "../packages/core/statusMoves";
import { nameOf } from "../packages/core/triagePage";
import { IdeaDesk } from "./fixtures/idea-desk";
import { ownerWrites as writes } from "./fixtures/owner-writes";

/* What the owner can do with the status of an issue from where it stands (PH-96, B189, W30, W21). */

const now = new Date("2026-12-22T12:00:00.000Z");
const at = now.getTime();
const prefs = defaults();
const added = (id: string, name: string, semantic: Definition["semantic"]): Definition => ({
  ...{ id, name, color: "#336699" },
  ...(semantic ? { semantic } : {}),
});
const desk = () => new IdeaDesk(now);
const moves = (d: IdeaDesk, id: string, stages = prefs.stages) =>
  statusMoves(d.p, d.item(id), { now: at, prefs: { stages } });
const names = (d: IdeaDesk, id: string, stages = prefs.stages) =>
  moves(d, id, stages).map(({ name }) => name);
const context = { now: at, prefs };

describe("what the menu offers", () => {
  test("each status has only what makes sense from there, named by what it does", () => {
    const d = desk();
    const id = d.issue("Print the case");
    expect(names(d, id)).toEqual(["Start it myself", "Mark as done"]);
    expect(moves(d, id)[0]).toMatchObject({ starts: true });
    d.change(id, { stage: "Doing" });
    expect(names(d, id)).toEqual(["Move back to To do", "Move to Review", "Mark as done"]);
    d.change(id, { stage: "Review" });
    expect(names(d, id)).toEqual([
      "Move back to To do",
      "Move back to In progress",
      "Mark as done",
    ]);
    d.change(id, { stage: "Done" });
    expect(names(d, id)).toEqual(["Reopen"]);
    expect(moves(d, id).some(({ starts }) => starts)).toBe(false);
  });

  test("a status of the owner's is there under its name, and Hub's own go by theirs", () => {
    const d = desk();
    const id = d.issue("Print the case");
    const stages = [
      ...prefs.stages.map((one) => (one.id === "Doing" ? { ...one, name: "Building" } : one)),
      added("7d0a86d1-52a5-4e55-9f5e-0a2f6f6f0c11", "Testing", "Doing"),
    ];
    // It isn't a claim: only Hub's own status for work starts it for them.
    expect(moves(d, id, stages).map(({ name, starts }) => [name, !!starts])).toEqual([
      ["Start it myself", true],
      ["Mark as done", false],
      ["Move to Testing", false],
    ]);
    d.change(id, { stage: "Review" });
    expect(names(d, id, stages)).toContain("Move back to Building");
  });

  test("nothing is offered while an agent works on it or something waits for an answer", () => {
    const d = desk();
    d.connect();
    const held = d.issue("Tune the filter");
    d.claim(held, -10);
    expect(moves(d, held)).toEqual([]);
    // Once that claim has run out, nobody holds it.
    expect(
      statusMoves(d.p, d.item(held), { now: at + 3_600_000, prefs }).map(({ name }) => name),
    ).toEqual(["Move back to To do", "Move to Review", "Mark as done"]);
    const done = d.issue("Print the case");
    d.deliver(done, -10);
    expect(moves(d, done)).toEqual([]);
    const asks = d.issue("Order the knobs");
    d.ask(asks, "Which size?", -10);
    expect(moves(d, asks)).toEqual([]);
  });

  test("a bug that nobody has decided on has no status to move", () => {
    const d = desk();
    expect(moves(d, d.bug("The knob squeaks"))).toEqual([]);
  });

  test("a subtask that isn't settled is in the way of Done only, and the menu says which", () => {
    const d = desk();
    const id = d.issue("Print the case");
    const step = d.issue("Cut the lid", { parent: id });
    d.claim(step, -10);
    const [start, done] = moves(d, id);
    expect(start).toMatchObject({ name: "Start it myself" });
    expect(start?.not).toBeUndefined();
    expect(done?.not).toMatch(/^It has .+ in it, which is with Builder\.$/);
  });

  test("a hold and work that comes first leave out what the store would refuse", () => {
    const d = desk();
    const [first, id] = [d.issue("Draw the case"), d.issue("Print the case")];
    d.change(id, { dependencies: [first] });
    expect(moves(d, id)).toEqual([]);
    d.change(first, { stage: "Done" });
    expect(names(d, id)).toEqual(["Start it myself", "Mark as done"]);
    d.act({ type: "hold", id, reason: "The parts are late" }, -5);
    expect(moves(d, id)).toEqual([]);
    d.act({ type: "unhold", id }, -4);
    d.change(id, { stage: "Doing" });
    d.act({ type: "hold", id, reason: "The parts are late" }, -3);
    expect(names(d, id)).toEqual(["Move back to To do", "Move to Review"]);
  });

  test("it can't be started while other work changes the same files", () => {
    const d = desk();
    const [one, other] = [d.issue("Tune the filter"), d.issue("Smooth the knob")];
    for (const id of [one, other]) d.change(id, { resources: ["firmware/filter"] });
    d.claim(one, -10);
    expect(names(d, other)).toEqual(["Mark as done"]);
  });
});

test("several at once go by the same rules, and what is left says why (W21)", async () => {
  const d = desk();
  const [first, waits, held, free] = [
    ...["Draw the case", "Print the case", "Order the knobs", "Label the jack"],
  ].map((title) => d.issue(title)) as [string, string, string, string];
  d.change(waits, { dependencies: [first] });
  d.act({ type: "hold", id: held, reason: "The parts are late" }, -5);
  const doing = { to: "status", id: "Doing" } as const;
  const { fits, left } = fitsOf(d.p, [waits, held, free], doing, context);
  expect(fits).toEqual([free]);
  expect(left.map(({ why }) => why)).toEqual([`is blocked by ${nameOf(d.p, first)}`, "is on hold"]);
  await changeMany(writes(d), d.p, [waits, held, free], doing, context);
  expect([waits, held, free].map((id) => d.item(id).stage)).toEqual(["To do", "To do", "Doing"]);
  expect(prefs.stages.map(moveSeveral)).toEqual([
    ...["Move to To do", "Move to In progress", "Move to Review", "Mark as done"],
  ]);
});

test("the question before Done names one issue and counts several", () => {
  const d = desk();
  const ids = ["Print the case", "Order the knobs"].map((title) => d.issue(title));
  expect(doneAsks(d.p, ids.slice(0, 1)).text).toMatch(
    /^Nobody has reviewed SY-\d+ yet\. Mark it as done anyway\?$/,
  );
  expect(doneAsks(d.p, ids)).toEqual({
    text: "Nobody has reviewed these 2 issues yet. Mark them as done anyway?",
  });
});

describe("the owner starts on it themselves", () => {
  test("it is theirs for half an hour, and Undo brings back who it was with", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.change(id, { worker: { kind: "Human", name: "Sam" } });
    const made = await startIssue(writes(d), id, prefs, at);
    expect(made.text).toMatch(/^You're working on SY-\d+ until \d+:\d+ [AP]M\.$/);
    expect(d.item(id)).toMatchObject({ stage: "Doing", worker: owner });
    expect(d.item(id).lease).toBeTruthy();
    if (!made.was) throw Error("Nothing to take back");
    const back = await undoStart(writes(d), id, made.was, prefs, at);
    expect(back).toMatchObject({ ok: true });
    expect(back.text).toMatch(/^Undone\. SY-\d+ is back in To do\.$/);
    expect(d.item(id)).toMatchObject({ stage: "To do", worker: { name: "Sam" } });
    expect(d.item(id).lease).toBeFalsy();
  });

  test("an agent that was faster keeps it, and nothing is written", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    const sends = writes(d);
    d.claim(id, -1);
    const writesBefore = d.p.revision;
    const made = await startIssue(sends, id, prefs, at);
    expect(made).toMatchObject({ ok: false });
    expect(made.text).toMatch(/^Builder has already started on SY-\d+, so it stays with them\.$/);
    expect(d.p.revision).toBe(writesBefore);
    expect(d.item(id).worker).toMatchObject({ name: "Builder" });
  });

  test("Undo leaves it where it went after that", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    const { was } = await startIssue(writes(d), id, prefs, at);
    d.change(id, { stage: "Review" });
    if (!was) throw Error("Nothing to take back");
    const back = await undoStart(writes(d), id, was, prefs, at);
    expect(back.ok).toBe(false);
    expect(back.text).toMatch(/has changed since, so that can't be undone\.$/);
    expect(d.item(id).stage).toBe("Review");
  });
});
