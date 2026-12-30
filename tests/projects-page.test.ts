import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Availability } from "../packages/contracts/locations";
import { defaults } from "../packages/contracts/preferences";
import { needsYou } from "../packages/core/now";
import {
  cardsNow,
  everyStatus,
  groupsOf,
  hiddenWords,
  lostWords,
  movedTo,
  orderNow,
  orders,
  placesOf,
  placesWords,
  type ShelfFrom,
  shelfOf,
  waitsThere,
} from "../packages/core/projectsPage";
import { triageRows } from "../packages/core/triagePage";
import { IdeaDesk } from "./fixtures/idea-desk";

/* The cards of Projects: what each is heading for, and what waits (W21, B134). */

const now = new Date("2026-12-24T12:00:00.000Z");
const { lanes, statuses } = defaults();
const none: ReadonlySet<string> = new Set();
/** A project as it stands, under another name, with what is said of it. */
const named = (p: Project, title: string, more: Partial<Project> = {}): Project => ({
  ...p,
  id: title.toLowerCase(),
  title,
  status: "Active",
  ...more,
});
function shelfFrom(projects: Project[], more: Partial<ShelfFrom> = {}): ShelfFrom {
  const triage = triageRows(projects, {
    standard: { review: undefined, now: now.getTime() },
    there: [],
  });
  const needs = needsYou({ projects, triage, now: now.getTime() });
  return {
    ...{ projects, choice: none, order: "name", statuses, lanes, entries: [], needs, triage },
    agents: new Map(),
    ...more,
  };
}
const look = (...from: Parameters<typeof shelfFrom>) => shelfOf(shelfFrom(...from));
const titles = ({ cards }: ReturnType<typeof shelfOf>) => cards.map(({ project }) => project.title);

test("a card names the epic in Now with its count, and what comes after it", () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  d.issue("Tune the filter", { parent: tune, stage: "Done" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  d.task(knob, "Read the datasheet", -100);
  for (const title of ["Print the case", "Write the manual"])
    d.issue(title, { kind: "Epic", lane: "Next" });
  d.issue("Sell it", { kind: "Epic", lane: "Later" });
  d.idea("A second knob", "", { agent: "" });
  // One that a coordinator still sorts isn't the owner's to count.
  d.idea("A third knob");
  const p = named(d.p, "Synth", { brief: "\nA synth that fits in a **coat pocket**.\n\nMore." });
  const [card] = look([p]).cards;
  expect(card).toMatchObject({
    now: { title: "Play a tune", done: 1, total: 2 },
    ahead: "2 next, 1 later, 1 idea",
    open: 1,
    // The owner's idea is new, and they haven't said yet what becomes of it.
    waits: 1,
    agents: 0,
  });
  expect(card?.goal).toBe("A synth that fits in a coat pocket.");
});

test("a card without plans, a brief or anything in Now says so by leaving it out", () => {
  const d = new IdeaDesk(now);
  const [empty] = look([named(d.p, "Synth", { brief: "" })]).cards;
  expect(empty).toMatchObject({ ahead: "", open: 0 });
  expect(empty).not.toHaveProperty("now");
  expect(empty).not.toHaveProperty("goal");
  // An epic with nothing in it yet has no count to show.
  d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  expect(look([named(d.p, "Synth")]).cards[0]?.now).toEqual({
    ...{ title: "Play a tune", done: 0, total: 0 },
  });
});

test("of several epics in Now the card names one that isn't finished, and counts the rest", () => {
  const d = new IdeaDesk(now);
  const over = d.issue("Print the case", { kind: "Epic", lane: "Now" });
  d.issue("Sand it", { parent: over, stage: "Done" });
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  d.issue("Smooth the knob", { parent: tune });
  const [card] = look([named(d.p, "Synth")]).cards;
  expect(card?.now?.title).toBe("Play a tune");
  expect(card?.ahead).toBe("1 more now");
});

test("a lane of the owner's own is told by its name", () => {
  const d = new IdeaDesk(now);
  d.issue("Sell it", { kind: "Epic", lane: "Later" });
  const [later] = lanes.filter(({ id }) => id === "Later");
  const own = [...lanes, { ...later, id: "someday", name: "Someday" }] as typeof lanes;
  const p = structuredClone(named(d.p, "Synth"));
  for (const { work } of p.history)
    if (work && "item" in work && work.item.title === "Sell it")
      (work.item as { lane: string }).lane = "someday";
  expect(look([p], { lanes: own }).cards[0]?.ahead).toBe("1 in Someday");
});

test("what waits is counted as in the Inbox, and what has the most stands first at the start", () => {
  const calm = new IdeaDesk(now);
  const busy = new IdeaDesk(now);
  busy.bug("The knob squeaks");
  busy.bug("The cable is loose");
  const rows = [named(calm.p, "Air"), named(busy.p, "Synth")];
  expect(look(rows).cards.map(({ waits }) => waits)).toEqual([0, 2]);
  expect(titles(look(rows, { order: "waits" }))).toEqual(["Synth", "Air"]);
  expect(Object.keys(orders)[0]).toBe("waits");
});

test("the last changed stands first when the owner asks for that, and else the name decides", () => {
  const old = new IdeaDesk(now);
  old.issue("Early", {});
  const fresh = new IdeaDesk(new Date("2026-12-25T12:00:00.000Z"));
  fresh.issue("Late", {});
  const rows = [named(old.p, "Air"), named(fresh.p, "Synth")];
  expect(titles(look(rows))).toEqual(["Air", "Synth"]);
  expect(titles(look(rows, { order: "changed" }))).toEqual(["Synth", "Air"]);
});

test("by status the cards stand in groups, in the order of Settings, and all of them show (B235)", () => {
  const { p } = new IdeaDesk(now);
  const busy = new IdeaDesk(now);
  busy.bug("The knob squeaks");
  const rows = [
    named(p, "Lamp", { status: "Paused" }),
    named(p, "Air"),
    named(p, "Radio", { status: "Planned" }),
    named(p, "Old", { status: "gone" }),
    named(busy.p, "Synth"),
  ];
  const groups = (more: Partial<ShelfFrom> = {}) =>
    groupsOf(look(rows, { order: "status", ...more }).cards).map(({ id, cards }) => [
      id,
      cards.map(({ project }) => project.title),
    ]);
  // In a group, what waits for the owner stands first. A status that is no more comes last.
  expect(groups()).toEqual([
    ["Active", ["Synth", "Air"]],
    ["Planned", ["Radio"]],
    ["Paused", ["Lamp"]],
    ["gone", ["Old"]],
  ]);
  const turned = [...statuses].reverse();
  expect(groups({ statuses: turned }).map(([id]) => id)).toEqual([
    ...["Paused", "Planned", "Active", "gone"],
  ]);
  expect(look(rows, { order: "status" }).status).toBe(everyStatus);
  // One status alone is still the owner's to choose.
  expect(groups({ status: "Paused" })).toEqual([["Paused", ["Lamp"]]]);
  // In every other order they are all one.
  expect(groups({ order: "name" })).toEqual([[undefined, ["Air", "Synth"]]]);
});

test("a card stays in the group it was put in until everything is put in its place anew (B235)", () => {
  const { p } = new IdeaDesk(now);
  const shelf = (status: string) =>
    shelfFrom([named(p, "Air"), named(p, "Synth", { status })], { order: "status" });
  const [had, from] = [shelfOf(shelf("Active")), shelf("Planned")];
  const next = shelfOf(from);
  // The order is the same, and still it belongs somewhere else.
  expect(titles(next)).toEqual(titles(had));
  expect(placesOf(next)).not.toBe(placesOf(had));
  expect(cardsNow(had.cards, next, from)).toMatchObject([
    { group: "Active", project: { status: "Active" } },
    { group: "Active", project: { status: "Planned" } },
  ]);
});

test("the owner's own order holds, whatever shows, and a new project comes last (B235)", () => {
  const { p } = new IdeaDesk(now);
  const [air, boat, lamp, synth] = [
    ...[named(p, "Air"), named(p, "Boat", { status: "Paused" })],
    ...[named(p, "Lamp"), named(p, "Synth")],
  ] as [Project, Project, Project, Project];
  const from = (own: string[], more: Partial<ShelfFrom> = {}) =>
    shelfFrom([air, boat, lamp, synth], { order: "own", own, ...more });
  // It starts as the cards are, also those that don't show now.
  expect(orderNow(shelfFrom([synth, lamp, boat, air]))).toEqual(["air", "boat", "lamp", "synth"]);
  expect(titles(shelfOf(from(["synth", "air"])))).toEqual(["Synth", "Air", "Lamp"]);
  // Next to one that shows, whatever stands between them and doesn't.
  const own = ["air", "boat", "lamp"];
  expect(movedTo(from(own), "synth", { before: "lamp" })).toEqual(["air", "boat", "synth", "lamp"]);
  expect(movedTo(from(own), "synth", { after: "air" })).toEqual(["air", "synth", "boat", "lamp"]);
  expect(movedTo(from(own), "air", { after: "synth" })).toEqual(["boat", "lamp", "synth", "air"]);
  // One that is out of Hub keeps its place for when it is back.
  expect(movedTo(from(["gone", "lamp", "air"]), "synth", { before: "lamp" })).toEqual([
    ...["gone", "synth", "lamp", "air", "boat"],
  ]);
  // Next to one that went meanwhile it stays where it was.
  expect(movedTo(from(own), "air", { before: "nothing" })).toEqual([...own, "synth"]);
});

test("active projects show first, and the page says how many have another status", () => {
  const { p } = new IdeaDesk(now);
  const rows = [
    named(p, "Air"),
    named(p, "Lamp", { status: "Paused" }),
    named(p, "Boat", { status: "Paused" }),
    named(p, "Radio", { status: "Planned" }),
  ];
  const page = look(rows);
  expect(page.status).toBe("Active");
  expect(titles(page)).toEqual(["Air"]);
  expect(hiddenWords(page)).toBe("Not shown: 1 Planned and 2 Paused.");
  expect(titles(look(rows, { status: "Paused" }))).toEqual(["Boat", "Lamp"]);
  const all = look(rows, { status: everyStatus });
  expect(titles(all)).toEqual(["Air", "Boat", "Lamp", "Radio"]);
  expect(hiddenWords(all)).toBeUndefined();
  // A status that was taken out of Settings can't hide everything.
  expect(look(rows, { status: "gone" }).status).toBe("Active");
});

test("without an active one all of them show, also among those chosen or looked for", () => {
  const { p } = new IdeaDesk(now);
  const lamp = named(p, "Lamp", { status: "Paused" });
  const rows = [named(p, "Air"), lamp];
  expect(look([lamp]).status).toBe(everyStatus);
  expect(titles(look(rows, { choice: new Set(["lamp"]) }))).toEqual(["Lamp"]);
  expect(titles(look(rows, { found: new Set(["lamp"]) }))).toEqual(["Lamp"]);
  expect(titles(look(rows, { found: new Set() }))).toEqual([]);
});

test("the choice of projects says what it leaves out, and what waits there", async () => {
  const d = new IdeaDesk(now);
  await d.loose("A lamp that folds");
  await d.loose("A boat of paper", undefined, "Scout");
  const busy = new IdeaDesk(now);
  busy.bug("The knob squeaks");
  const rows = [named(d.p, "Air"), named(busy.p, "Synth"), named(d.p, "Radio")];
  const entries = d.entries;
  const all = look(rows, { entries });
  expect(all.left).toBeUndefined();
  expect(all.ideas.map(({ title }) => title)).toEqual(["A lamp that folds"]);
  expect(all.theirs.map(({ title }) => title)).toEqual(["A boat of paper"]);
  const some = look(rows, { entries, choice: new Set(["air"]) });
  expect(titles(some)).toEqual(["Air"]);
  expect(some.left).toBe(
    "2 other projects and 1 idea without a project aren't shown. 1 thing is waiting for you there.",
  );
  expect([some.ideas, some.theirs]).toEqual([[], []]);
  const both = rows.slice(0, 2);
  expect(look(both, { choice: new Set(["synth"]) }).left).toBe("1 other project isn't shown.");
  expect(look(both, { choice: new Set(["air", "synth"]) }).left).toBe(
    "These are all your projects.",
  );
});

test("a folder that Hub can't find is told once Hub has looked at all of them", () => {
  const at = (...ids: string[]) => ({ locations: ids.map((id) => ({ id })) }) as unknown as Project;
  const said = (p: Project, health: Record<string, Availability>) => placesWords(p, health);
  expect(said(at(), {})).toBeUndefined();
  expect(said(at("a"), {})).toBeUndefined();
  expect(said(at("a"), { a: "available" })).toBeUndefined();
  expect(said(at("a"), { a: "missing" })).toBe("Hub can't find its folder.");
  expect(said(at("a", "b"), { a: "offline" })).toBeUndefined();
  expect(said(at("a", "b"), { a: "offline", b: "available" })).toBe(
    "Hub can't find 1 of its 2 folders.",
  );
  expect(said(at("a", "b"), { a: "offline", b: "missing" })).toBe(
    "Hub can't find any of its folders.",
  );
  expect(lostWords(1)).toBe("1 project has a folder that Hub can't find.");
  expect(lostWords(2)).toBe("2 projects have a folder that Hub can't find.");
});

test("only another card or another order moves anything, and each card says what is so now", () => {
  const d = new IdeaDesk(now);
  d.issue("Tune the filter");
  const before = look([named(d.p, "Air"), named(d.p, "Synth")]);
  // One more of what a card counts already.
  d.issue("Smooth the knob");
  const after = look([named(d.p, "Air"), named(d.p, "Synth")]);
  expect(after.cards[0]?.open).toBe(2);
  expect(placesOf(after)).toBe(placesOf(before));
  expect(placesOf(look([named(d.p, "Air")]))).not.toBe(placesOf(before));
  // An epic brings a line, for which the card has to find room.
  d.issue("Play a tune", { kind: "Epic", lane: "Next" });
  expect(placesOf(look([named(d.p, "Air"), named(d.p, "Synth")]))).toBe(placesOf(before));
  // One that belongs to another status now is still there with it, and one that is gone says so.
  const air = { ...named(d.p, "Air"), status: "Paused" };
  const from = shelfFrom([air]);
  const [first, second] = cardsNow(before.cards, shelfOf(from), from);
  expect(first).toMatchObject({ project: air, open: 2, ahead: "1 next" });
  expect(first?.gone).toBeUndefined();
  expect(second).toMatchObject({ project: { title: "Synth" }, gone: true });
});

test("a project the owner has just made shows beside those that are chosen", () => {
  const { p } = new IdeaDesk(now);
  const rows = [named(p, "Air"), named(p, "Kite"), named(p, "Synth")];
  const page = look(rows, { choice: new Set(["air"]), made: "kite" });
  expect(titles(page)).toEqual(["Air", "Kite"]);
  expect(page.left).toBe("1 other project isn't shown.");
  // While none is chosen, all of them show anyway.
  expect(look(rows, { made: "kite" }).left).toBeUndefined();
});

test("what waits in a project that doesn't show is said with it", () => {
  const d = new IdeaDesk(now);
  d.idea("A second knob", "", { agent: "" });
  const lamp = named(d.p, "Lamp", { status: "Paused" });
  const air = named(new IdeaDesk(now).p, "Air");
  expect(hiddenWords(look([air, lamp]))).toBe(
    "Not shown: 1 Paused. 1 thing is waiting for you there.",
  );
  const all = look([air, lamp], { status: everyStatus });
  expect(waitsThere(all.cards)).toBe("1 thing is waiting for you there.");
  expect(waitsThere(all.cards.slice(0, 1))).toBeUndefined();
});
