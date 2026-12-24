import { expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import type { Item, WorkInput } from "../packages/contracts/work";
import {
  claimed,
  epicsFor,
  givenTo,
  holderOf,
  owner,
  partsOf,
  people,
  personId,
  typeName,
} from "../packages/core/issuePanel";
import { withLabels } from "../packages/core/preferences";
import { TriageDesk } from "./fixtures/triage-desk";

/* What the issue panel shows beside an item's own fields (B127). Synthetic projects in memory only. */

const at = new Date("2026-12-23T12:00:00Z");
const titles = (rows: Item[]) => rows.map((one) => one.title);

test("bugs, issues and agents' own steps are told apart, with what is open first", () => {
  const d = new TriageDesk(at);
  const epic = d.issue("Filter", { kind: "Epic" });
  const done = d.issue("Cut the board", { parent: epic });
  d.change(done, { stage: "Done" });
  const knob = d.issue("Cutoff knob", { parent: epic });
  const [hum, pop] = [d.bug("Hum", ""), d.bug("Pop", "")];
  d.decide(hum, { outcome: "accept", under: epic }, -10, "");
  d.decide(pop, { outcome: "accept", under: epic }, -10, "");
  d.decide(pop, { outcome: "back" }, -9, "");
  d.decide(pop, { outcome: "drop" }, -8, "");
  // An idea is no work until it is planned.
  const idea = d.idea("Notch mode", "", { fields: { parent: epic } });
  expect(titles(partsOf(d.p, d.item(epic)).issues)).toEqual(["Cutoff knob", "Cut the board"]);
  expect(titles(partsOf(d.p, d.item(epic)).bugs)).toEqual(["Hum"]);
  d.decide(idea, { outcome: "accept" }, -7, "");
  expect(titles(partsOf(d.p, d.item(epic)).issues)).toContain("Notch mode");

  d.claim(knob, -6);
  d.task(knob, "Measure", -5);
  const parts = partsOf(d.p, d.item(knob));
  expect(titles(parts.steps)).toEqual(["Measure"]);
  expect([parts.done, parts.issues, parts.bugs]).toEqual([0, [], []]);
});

test("a bug is called one, whoever found it and wherever it stands (B139)", () => {
  const d = new TriageDesk(at);
  const { kinds } = withLabels(defaults(), []);
  const task = d.issue("Cut the board");
  const epic = d.issue("Filter", { kind: "Epic" });
  const reported = d.bug("Hum", "");
  const request = d.send(task, "Builder", -30);
  const found = crypto.randomUUID();
  const back = { type: "return", id: task, request, note: "It pops" };
  d.act({ ...back, bug: { id: found, title: "It pops" } } as WorkInput, -20);
  const names = () => [task, epic, reported, found].map((id) => typeName(d.item(id), kinds));
  expect(names()).toEqual(["Task", "Epic", "Bug", "Bug"]);
  d.decide(reported, { outcome: "accept", under: epic }, 1, "");
  expect(names()).toEqual(["Task", "Epic", "Bug", "Bug"]);
});

test("a bug that a check found stays with that work, wherever it was moved to", () => {
  const d = new TriageDesk(at);
  const knob = d.issue("Cutoff knob");
  const other = d.issue("Case");
  const request = d.deliver(knob, -30);
  d.act(
    {
      type: "return",
      id: knob,
      request,
      note: "It sticks",
      bug: { id: "6f1f7f4e-1a5e-4b0a-9a55-0f5c2b1d7a01", title: "It sticks" },
    },
    -20,
  );
  const bug = "6f1f7f4e-1a5e-4b0a-9a55-0f5c2b1d7a01";
  expect(titles(partsOf(d.p, d.item(knob)).bugs)).toEqual(["It sticks"]);
  d.change(bug, { parent: other });
  expect(titles(partsOf(d.p, d.item(knob)).bugs)).toEqual(["It sticks"]);
  expect(titles(partsOf(d.p, d.item(other)).bugs)).toEqual(["It sticks"]);
});

test("who has it is one person, and a live claim keeps its worker", () => {
  const d = new TriageDesk(at);
  const sam = { kind: "Human", name: "Sam" } as const;
  // The owner has an entry of their own in the list, so they aren't in it by name.
  const id = d.issue("Cutoff knob", { assignee: sam, reviewer: owner });
  expect(holderOf(d.item(id))).toEqual(sam);
  d.claim(id, -5);
  const now = at.getTime();
  expect(claimed(d.item(id), now)).toBe(true);
  expect(claimed(d.item(id), now + 60 * 60_000)).toBe(false);
  expect(holderOf(d.item(id))?.name).toBe("Builder");
  expect(givenTo(d.item(id), owner, now)).toEqual({ assignee: owner });
  // Run out, it is nobody's, and giving it to somebody replaces both.
  expect(givenTo(d.item(id), owner, now + 60 * 60_000)).toEqual({ assignee: owner, worker: owner });
  expect(givenTo(d.item(id), null, now + 60 * 60_000)).toEqual({ assignee: null, worker: null });
  expect(people(d.p).map(personId)).toEqual(["Agent:Builder", "Human:Sam"]);
});

test("work goes into planned epics only, and never into itself", () => {
  const d = new TriageDesk(at);
  const [filter, case_] = [d.issue("Filter", { kind: "Epic" }), d.issue("Case", { kind: "Epic" })];
  d.issue("Cutoff knob");
  d.idea("Sampler", "", { fields: { kind: "Epic" } });
  expect(titles(epicsFor(d.p))).toEqual(["Filter", "Case"]);
  expect(titles(epicsFor(d.p, d.item(filter)))).toEqual(["Case"]);
  expect(case_).toBeTruthy();
});
