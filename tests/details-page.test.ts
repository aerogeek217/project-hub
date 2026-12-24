import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import { details } from "../packages/core";
import { entrySaid, namesIn, ofItem, workSaid } from "../packages/core/activity";
import { type DetailsOpen, detailsSeen, noneWanted, suggested } from "../packages/core/detailsPage";
import { focus } from "../packages/core/focus";
import { changedIn, clashes, fieldText, isThere } from "../packages/core/projectFields";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";

/* The Details of a project: what in them would move, and what a form there may write (B134). */

const now = new Date("2026-12-24T12:00:00.000Z");
const closed: DetailsOpen = { view: undefined, requirements: false, sessions: false };
const seen = (project: Project, open: Partial<DetailsOpen> = {}, waits = 0) => {
  const data = focus(project, () => 0, now, []);
  return detailsSeen({ project, data, waits, needs: [] }, { ...closed, ...open }, now, undefined);
};
const wants = (title: string) => ({
  ...{ title, statement: "It does." },
  criteria: [{ text: "Yes" }],
});

test("what an agent writes shows in the Details only where something open has it", () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  const before = d.p;
  d.act({ type: "progress", id, note: "Measured it" }, -1, "Builder");
  expect(seen(d.p)).toBe(seen(before));
  expect(seen(d.p, { requirements: true })).toBe(seen(before, { requirements: true }));
  expect(seen(d.p, { view: "docs" })).toBe(seen(before, { view: "docs" }));
  // Each change is a line of the history.
  expect(seen(d.p, { view: "history" })).not.toBe(seen(before, { view: "history" }));
  // One more open issue is in a link of every page.
  d.issue("Order the knobs");
  for (const view of [undefined, "docs", "release"] as const)
    expect(seen(d.p, { view })).not.toBe(seen(before, { view }));
});

test("a requirement that an agent suggests is said in the closed fold, by where it waits", () => {
  const d = new IdeaDesk(now);
  expect(noneWanted(d.p)).toBe("none yet");
  const before = d.p;
  d.propose(wants("Shelves open from chat"), "Three asked.", undefined, -3);
  expect(noneWanted(d.p)).toBe("1 suggested, waiting in your Inbox");
  expect(suggested(d.p)).toHaveLength(1);
  expect(seen(d.p)).not.toBe(seen(before));
  d.propose(wants("Louder"), "Two asked.", undefined, -2);
  expect(noneWanted(d.p)).toBe("2 suggested, waiting in your Inbox");
});

test("one that was put away isn't none", () => {
  const d = new IdeaDesk(now);
  d.act({ type: "requirement", fields: wants("Stay in tune") }, -10);
  const [id = ""] = [...requirements(d.p).keys()];
  d.act({ type: "requirement", id, state: "deferred" }, -9);
  expect(noneWanted(d.p)).toBe("1 dropped or kept for later");
});

test("a form writes only what the owner changed, and asks only about the same field", () => {
  const d = new IdeaDesk(now);
  const opened = { ...details(d.p), brief: "Line one\r\nLine two", nextAction: "Buy knobs" };
  // A text box has its own line endings, which is no change.
  const typed = { ...opened, brief: "Line one\nLine two", status: "Paused" };
  expect(changedIn(opened, typed)).toEqual({ status: "Paused" });
  expect(changedIn(opened, { ...typed, key: undefined, tags: ["Studio"] })).toEqual({
    ...{ key: undefined, status: "Paused", tags: ["Studio"] },
  });
  const changed = changedIn(opened, typed);
  // Something else was written meanwhile.
  expect(clashes(opened, changed, { ...opened, nextAction: "Sand the case" })).toEqual([]);
  // The same field has the same new value, so there is nothing to ask or to write.
  expect(clashes(opened, changed, { ...opened, status: "Paused" })).toEqual([]);
  expect(isThere(changed, { ...opened, status: "Paused" })).toBe(true);
  expect(isThere(changed, opened)).toBe(false);
  expect(clashes(opened, changed, { ...opened, status: "Complete" })).toEqual(["status"]);
  // One the owner emptied counts as theirs too.
  expect(clashes(opened, { nextAction: "" }, { ...opened, nextAction: "Sand it" })).toEqual([
    "nextAction",
  ]);
});

test("a field reads as the page says it", () => {
  const prefs = defaults();
  const f = {
    ...details(new IdeaDesk(now).p),
    ...{ priority: "High", tags: ["Studio", "Home"], revisitDate: "2027-01-15", nextAction: "" },
  };
  expect(fieldText(prefs, f, "priority")).toBe("High");
  expect(fieldText(prefs, f, "tags")).toBe("Studio, Home");
  expect(fieldText(prefs, f, "revisitDate")).toBe("January 15, 2027");
  expect(fieldText(prefs, f, "nextAction")).toBe("");
  expect(fieldText(prefs, f, "cover")).toBe("");
});

test("in the history a title can't leave its quotation marks, and names stand outside them", () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Print” the “case");
  d.claim(id, -8);
  d.act(
    { type: "handoff", id, worker: { kind: "Agent", name: "Tester" }, note: "Yours" },
    -7,
    "Builder",
  );
  const entry = d.p.history.at(-1);
  if (!entry || !ofItem(entry)) throw Error("No entry");
  const said = workSaid(entry, workspace(d.p).items) ?? "";
  expect(said.match(/[“”]/g)).toEqual(["“", "”"]);
  expect(said).toContain('“Print" the "case”');
  expect(namesIn(entry)).toEqual(entrySaid(entry, () => "").names);
});
