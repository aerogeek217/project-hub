import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import type { Item } from "../packages/contracts/work";
import { details } from "../packages/core";
import { entrySaid, namesIn, ofItem, workSaid } from "../packages/core/activity";
import {
  type DetailsOpen,
  detailsPlaces,
  noneWanted,
  placedIn,
  rowsNow,
  suggested,
} from "../packages/core/detailsPage";
import { focus } from "../packages/core/focus";
import {
  changedIn,
  clashes,
  editedIn,
  fieldsFrom,
  fieldText,
  isThere,
  sameTyped,
  typedFrom,
} from "../packages/core/projectFields";
import { requirementRows } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";

/* The Details of a project: what in them would move, and what a form there may write (B134). */

const now = new Date("2026-12-24T12:00:00.000Z");
const closed: DetailsOpen = { view: undefined, requirements: false, sessions: false };
const areas = (project: Project) => focus(project, () => 0);
const places = (project: Project, open: Partial<DetailsOpen> = {}, at = now) =>
  detailsPlaces(
    { project, data: areas(project), waits: 0, needs: [], now: at.getTime() },
    { ...closed, ...open },
    undefined,
  );
const wants = (title: string) => ({
  ...{ title, statement: "It does." },
  criteria: [{ text: "Yes" }],
});

test("what an agent writes waits in the Details only where something would move", () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  d.act({ type: "requirement", fields: wants("Stay in tune") }, -7);
  const before = d.p;
  d.act({ type: "progress", id, note: "Measured it" }, -1, "Builder");
  d.issue("Order the knobs");
  const open = { requirements: true };
  for (const at of [{}, { view: "docs" }, { view: "release" }] as const)
    expect(places(d.p, at)).toBe(places(before, at));
  // Each change is a line of the history.
  expect(places(d.p, { view: "history" })).not.toBe(places(before, { view: "history" }));
  // One more issue in no requirement is only a number in a row, or else a row of its own.
  expect(places(d.p, open)).toBe(places(before, open));
  d.propose(wants("Louder"), "Two asked.", undefined, 0);
  expect(places(d.p)).toBe(places(before));
  expect(places(d.p, open)).not.toBe(places(before, open));
});

test("a requirement stays in its row, and says how it stands by now", () => {
  const d = new IdeaDesk(now);
  d.act({ type: "requirement", fields: wants("Stay in tune") }, -7);
  d.act({ type: "requirement", fields: wants("Louder") }, -6);
  const [tune = ""] = [...requirements(d.p).keys()];
  const rows = (p: Project) => requirementRows(p, areas(p).areas);
  const had = rows(d.p);
  d.act({ type: "requirement", id: tune, state: "deferred" }, -1);
  d.propose(wants("Quieter"), "One asked.", undefined, 0);
  const [row] = rowsNow(had, rows(d.p));
  const text = (one: string) =>
    row?.open.find(({ view }) => view.record.title === one)?.standing.text;
  expect(row?.open).toHaveLength(2);
  expect(text("Stay in tune")).toBe("Kept for later");
  expect(row?.counts.total).toBe(1);
  // Those that were put there anew have it folded away.
  expect(rows(d.p)[0]?.folded).toHaveLength(1);
});

test("an issue stays in the group it was put in, and the group counts who is there by now", () => {
  const item = (id: string) => ({ id }) as Item;
  const row = (id: string, group: "a" | "b" | "c") => ({ item: item(id), group });
  const had = [row("1", "a"), row("2", "a"), row("3", "b")];
  const now = [row("1", "a"), row("2", "b"), row("4", "a"), row("5", "a")];
  const put = placedIn(["a", "b", "c"] as const, (one) => one.group, had, now);
  expect(put.map(({ group, count, rows }) => [group, count, rows.map((r) => r.moved)])).toEqual([
    ["a", 3, [false, true]],
    ["b", 1, [true]],
  ]);
  expect(put[1]?.rows[0]).toMatchObject({ id: "3", row: undefined });
});

test("a requirement that an agent suggests is said in the closed fold, by where it waits", () => {
  const d = new IdeaDesk(now);
  expect(noneWanted(d.p)).toBe("none yet");
  const before = d.p;
  d.propose(wants("Shelves open from chat"), "Three asked.", undefined, -3);
  expect(noneWanted(d.p)).toBe("1 suggested, waiting in your Inbox");
  expect(suggested(d.p)).toHaveLength(1);
  // The closed fold has one line, and keeps its height whatever it says.
  expect(places(d.p)).toBe(places(before));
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

test("a form has a text for each field, and only what the owner touched is written (B235)", () => {
  const prefs = defaults();
  const f = {
    ...details(new IdeaDesk(now).p),
    ...{ categories: ["Electronics"], tags: ["Studio", "Home"], revisitDate: null, brief: "Hum" },
  };
  const was = typedFrom(prefs, f);
  expect(was).toMatchObject({ tags: "Studio, Home", revisitDate: "", categories: "Electronics" });
  expect(changedIn(f, fieldsFrom(prefs, was))).toEqual({});
  expect(sameTyped(was, { ...was })).toBe(true);
  const typed = { ...was, tags: "Studio", revisitDate: "2027-01-15", key: " " };
  expect(sameTyped(was, typed)).toBe(false);
  expect(editedIn(prefs, { ...f, key: "SY" }, { ...was, key: "SY" }, typed)).toEqual({
    ...{ tags: ["Studio"], revisitDate: "2027-01-15", key: undefined },
  });
  // Settings has another name for a label since the form opened. That is no change of the owner's.
  const renamed = {
    ...prefs,
    categories: prefs.categories.map((one) =>
      one.id === "Electronics" ? { ...one, name: "Circuits" } : one,
    ),
  };
  expect(editedIn(renamed, f, was, { ...was, brief: "Buzz" })).toEqual({ brief: "Buzz" });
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
