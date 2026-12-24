import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import { needsYou } from "../packages/core/now";
import {
  ahead,
  askedOf,
  columnsOf,
  type Doing,
  doneHere,
  doneWords,
  epicsOf,
  goalOf,
  ideaWords,
  issuesOf,
  leftOutHere,
  linksTo,
  metWords,
  type Picture,
  type PictureInput,
  pictureId,
  pictureOf,
  recentOf,
  startedWords,
  theirsWords,
  worksWords,
} from "../packages/core/picture";
import { countsOf, pictureNow, placesOfPicture, type Stands } from "../packages/core/pictureNow";
import {
  type PictureFolds,
  type PictureFrom,
  pictureView,
  showsAtOnce,
} from "../packages/core/pictureView";
import { requirementKey, requirements } from "../packages/core/requirements";
import { triageRows } from "../packages/core/triagePage";
import { IdeaDesk } from "./fixtures/idea-desk";
import { goesBy } from "./fixtures/levels";

/* The epics of a project: which card stands for what, and where (W21, W23, B132, B152). */

const now = new Date("2026-12-22T12:00:00.000Z");
const { lanes, stages } = defaults();
const names = { lanes, stages };
function look(
  d: IdeaDesk,
  {
    projects = [d.p],
    coordinator = false,
    ...more
  }: Partial<PictureInput> & { coordinator?: boolean } = {},
) {
  const there = coordinator ? [{ name: "Coordinator", sessions: [] }] : [];
  const triage = triageRows([...projects], { standard: goesBy(), there });
  const needs = needsYou({ projects: [...projects], triage, now: now.getTime() });
  return pictureOf({ projects, needs, triage, moves: [], lanes, ...more });
}
const card = ({ cards }: Picture, title: string) => {
  const found = cards.find((one) => one.title === title);
  if (!found) throw Error(`No card for ${title}`);
  return found;
};
const titles = (rows: readonly { title: string }[]) => rows.map(({ title }) => title);
const epicAt = (d: IdeaDesk, title: string) => {
  const found = epicsOf(d.p).find((one) => one.title === title);
  if (!found) throw Error(`No epic ${title}`);
  return found.id;
};
/** What counts in an epic, which its card and its page share. */
const inside = (d: IdeaDesk, title: string) => titles(issuesOf(d.p, epicAt(d, title)));
const metOf = (d: IdeaDesk, title: string) => metWords(askedOf(d.p, epicAt(d, title)));
const epic = (d: IdeaDesk, title: string, more: object = {}) =>
  d.issue(title, { kind: "Epic", ...more });
const met = (texts: string[]) => ({ criteria: texts.map((text) => ({ text })) });

test("an epic is one card in its lane, and counts its issues and not agents' steps (W21, B132)", () => {
  const d = new IdeaDesk(now);
  const first = epic(d, "Play a tune", { lane: "Now" });
  epic(d, "Print the case", { lane: "Later" });
  d.issue("Tune the filter", { parent: first, stage: "Done" });
  const knob = d.issue("Smooth the knob", { parent: first });
  d.issue("Sand the knob", { kind: "Subtask", parent: knob });
  d.task(knob, "Read the datasheet", -100);
  // An idea in it is no plan, and what was dropped is nowhere.
  d.idea("A second knob", "", { agent: "", fields: { parent: first } });
  const gone = d.issue("Add a fan", { parent: first });
  d.act({ type: "dismiss", id: gone }, -50);
  // A bug counts once it is accepted.
  const bug = d.bug("The knob squeaks", "", { agent: "", fields: { parent: first } });
  d.bug("The cable is loose", "", { agent: "", fields: { parent: first } });
  d.decide(bug, { outcome: "accept" }, -5, "");
  const page = look(d);
  expect(titles(page.cards)).toEqual(["Play a tune", "Print the case"]);
  expect(card(page, "Play a tune")).toMatchObject({
    ...{ column: "Now", done: 1, total: 3 },
    // The idea and the bug nobody has sorted.
    unplanned: 2,
  });
  expect(doneWords(card(page, "Play a tune"))).toBe("1 of 3 done");
  expect(inside(d, "Play a tune")).toEqual([
    "Tune the filter",
    "Smooth the knob",
    "The knob squeaks",
  ]);
  expect(inside(d, "Print the case")).toEqual([]);
  expect(doneWords(card(page, "Print the case"))).toBe("No issues yet");
  expect(doneWords(card(page, "Print the case"), true)).toBe("No issues");
  expect(columnsOf(page.cards, names).map(({ name, cards }) => [name, titles(cards)])).toEqual([
    ["Now", ["Play a tune"]],
    ["Next", []],
    ["Later", ["Print the case"]],
    ["Done", []],
  ]);
});

test("an epic in another one has a card of its own, and an issue counts in the nearest (B132)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const filter = epic(d, "A better filter", { lane: "Next", parent: sound });
  d.issue("Measure it", { parent: filter });
  d.issue("Move the mixer", { parent: sound });
  expect(inside(d, "Sound")).toEqual(["Move the mixer"]);
  expect(inside(d, "A better filter")).toEqual(["Measure it"]);
  // Once the inner epic is put away it holds nothing, and the next one above does.
  d.act({ type: "dismiss", id: filter }, -5);
  expect(inside(d, "Sound").sort()).toEqual(["Measure it", "Move the mixer"]);
});

test("an epic that serves one requirement is one card, met only by the owner's check (ADR 0066)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const tune = d.need("Stay in tune", { ...met(["Cold", "Warm", "On mains"]), capability: sound });
  const piece = d.piece("Tune the filter", [tune], { parent: sound, stage: "Done" });
  expect(piece).toBeTruthy();
  // All of its issues are done, and that says nothing about what is met.
  expect(look(d).cards).toHaveLength(1);
  expect(card(look(d), "Sound")).toMatchObject({ done: 1, total: 1 });
  expect(metOf(d, "Sound")).toBe("0 of 3 criteria met");
  d.check([tune], -90, [2]);
  expect(metOf(d, "Sound")).toBe("2 of 3 criteria met");
  const bug = [...requirements(d.p).values()][0]?.work.at(-1);
  if (bug) d.move(bug, "Done", -80);
  d.check([tune], -70);
  expect(metOf(d, "Sound")).toBe("3 of 3 criteria met");
});

test("a requirement with no criteria says so in words (B132)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound");
  const sweep = d.need("Sweep without clicks", { capability: sound });
  expect(metOf(d, "Sound")).toBe("Requirement, not met yet");
  d.piece("Smooth the knob", [sweep], { parent: sound, stage: "Done" });
  d.check([sweep]);
  expect(metOf(d, "Sound")).toBe("Requirement, met");
});

test("several requirements of one epic share its card, and only accepted ones count (B132)", () => {
  const d = new IdeaDesk(now);
  const way = d.underWay();
  const page = look(d);
  expect(titles(page.cards)).toEqual(["Sound", "Power"]);
  expect(metOf(d, "Sound")).toBe("3 requirements, 1 met");
  expect(metOf(d, "Power")).toBe("2 requirements, 0 met");
  // One that is put off leaves one, which is told with its criteria again.
  d.set(way.charge, "deferred");
  expect(metOf(d, "Power")).toBe("0 of 2 criteria met");
  // A dropped one stands nowhere, and one with no epic is listed below the columns.
  expect(page.without).toEqual([]);
  const quiet = d.need("Make no noise", met(["At night"]));
  const view = requirements(d.p).get(quiet);
  expect(look(d).without).toMatchObject([
    {
      title: "Make no noise",
      met: "0 of 1 criterion met",
      key: view && requirementKey(d.p, view),
    },
  ]);
  // It is there as well once its epic is put away.
  const away = way.power;
  d.act({ type: "dismiss", id: away }, 1);
  expect(titles(look(d).without)).toEqual(["Last a day on one charge", "Make no noise"]);
});

test("an issue counts once, also when it is linked to a requirement of another epic (B132)", () => {
  const d = new IdeaDesk(now);
  const [sound, power] = [epic(d, "Sound"), epic(d, "Power")];
  const tune = d.need("Stay in tune", { capability: sound });
  const day = d.need("Last a day", { capability: power });
  d.piece("Fit a cell", [tune, day]);
  d.piece("Quiet the charger", [tune], { parent: power });
  d.issue("Paint the case");
  const page = look(d);
  expect(inside(d, "Sound")).toEqual(["Fit a cell"]);
  expect(inside(d, "Power")).toEqual(["Quiet the charger"]);
  expect(titles(page.loose)).toEqual(["Paint the case"]);
});

test("only an epic with exactly one requirement gives it to an issue that is put in it (B132)", () => {
  const d = new IdeaDesk(now);
  const [sound, power, bare] = [epic(d, "Sound"), epic(d, "Power"), epic(d, "Case")];
  const tune = d.need("Stay in tune", { capability: sound });
  d.need("Last a day", { capability: power });
  d.need("Charge over USB-C", { capability: power });
  const put = d.need("Glow in the dark", { capability: bare });
  d.set(put, "deferred");
  expect(linksTo(d.p, sound)?.record.id).toBe(tune);
  expect(linksTo(d.p, power)).toBeUndefined();
  expect(linksTo(d.p, bare)).toBeUndefined();
});

test("an epic is in Done once it was closed, and not before, whatever is in it (B152)", () => {
  const d = new IdeaDesk(now);
  const day = 24 * 60;
  const sound = epic(d, "Sound", { lane: "Now" });
  const tune = d.need("Stay in tune", { capability: sound });
  const piece = d.piece("Tune the filter", [tune], { parent: sound });
  d.move(piece, "Done", -190);
  // All of it is done, and still the owner is the one who closes it.
  expect(card(look(d), "Sound")).toMatchObject({ column: "Now", done: 1, total: 1 });
  // What it says of itself in the store is no column.
  d.move(sound, "Doing", -180);
  expect(card(look(d), "Sound").column).toBe("Now");
  d.move(piece, "To do", -170);
  d.move(sound, "Done", -160);
  expect(card(look(d), "Sound").column).toBe(doneHere);
  // What was closed last comes first, and what is older than a week is told apart.
  const [box, case_] = [epic(d, "Box"), epic(d, "Case")];
  d.move(box, "Done", -8 * day);
  d.move(case_, "Done", -10);
  const done = columnsOf(look(d).cards, names).at(-1);
  expect(titles(done?.cards ?? [])).toEqual(["Case", "Sound", "Box"]);
  expect(recentOf(done?.cards ?? [], now.getTime())).toBe(2);
});

test("a card counts what waits for the owner in it and names who works on it (W23, B132)", () => {
  const d = new IdeaDesk(now);
  const [sound, power] = [epic(d, "Sound"), epic(d, "Power")];
  const [filter, knob] = ["Tune the filter", "Smooth the knob"].map((title) =>
    d.issue(title, { parent: sound }),
  );
  if (!filter || !knob) throw Error("No issues");
  d.deliver(filter, -60);
  d.ask(knob, "Which knob?", -50);
  // Five reports are one row in the Inbox, and each still counts here.
  for (let n = 0; n < 5; n++) {
    const id = d.bug(`Report ${n}`, "", { fields: { parent: power } });
    d.decide(id, { outcome: "accept", leave: true, note: "Worth a look" }, -10);
  }
  const page = look(d, { coordinator: true });
  expect(card(page, "Sound").waits).toBe(2);
  expect(card(page, "Power").waits).toBe(5);
  const item = issuesOf(d.p, sound)[0];
  if (!item) throw Error("No issue");
  const row = { project: d.p, item, agent: "Builder", session: null, heard: null };
  const tasks = { done: 0, total: 0 } as never;
  const moves = [
    { ...row, tasks, state: "working" as const },
    { ...row, tasks, state: "quiet" as const, agent: "Tester" },
    { ...row, tasks, state: "lapsed" as const, agent: "Planner" },
  ];
  expect(card(look(d, { moves }), "Sound").agents).toEqual(["Builder", "Tester"]);
  expect(worksWords([])).toBeUndefined();
  expect(worksWords(["Builder"])).toBe("Builder is working");
  expect(worksWords(["Builder", "Tester"])).toBe("Builder and Tester are working");
  expect(worksWords(["A", "B", "C"])).toBe("A and 2 more are working");
  // Under another lane than Now the card says that, and has the way to Now beside it.
  expect(card(look(d, { moves }), "Sound").starts).toBeUndefined();
  d.change(sound, { lane: "Next" }, -6);
  expect(card(look(d, { moves }), "Sound").starts).toBe(true);
  expect(startedWords(["Builder"])).toBe("Builder has started on this");
  expect(startedWords(["Builder", "Tester"])).toBe("Builder and Tester have started on this");
});

test("the owner's ideas show, and those of agents are told in one line (W23, B129, B132)", async () => {
  const d = new IdeaDesk(now);
  const mine = d.act(
    {
      type: "create",
      fields: { kind: "Issue", title: "Glow in the dark" },
      suggest: "park",
      origin: "idea",
    },
    -100,
  );
  const passed = d.idea("A second filter", "", { minutes: -90 });
  d.decide(passed, { outcome: "accept", leave: true, note: "Worth keeping" }, -80);
  d.idea("A cheaper knob", "", { minutes: -70 });
  const kept = d.idea("Paint it red", "", { minutes: -60 });
  d.decide(kept, { outcome: "park", note: "Not now" }, -50);
  await d.loose("A weather station");
  await d.loose("A robot arm", "It waves", "Builder");
  const page = look(d, { coordinator: true, entries: d.entries });
  // What waits for the owner comes first, and then the newest.
  expect(titles(page.ideas)).toEqual(["A second filter", "Glow in the dark", "A weather station"]);
  expect(page.ideas[0]).toMatchObject({ title: "A second filter", waits: true, from: "Builder" });
  expect(page.ideas.find(({ of }) => of === mine)).toMatchObject({ from: "you" });
  expect(page.theirs.map(({ title, theirs }) => [title, theirs]).sort()).toEqual([
    ["A cheaper knob", "sorting"],
    ["A robot arm", "nobody"],
    ["Paint it red", "kept"],
  ]);
  expect(theirsWords(page.theirs)).toBe(
    "Show 3 from agents: 1 your coordinator hasn't sorted yet, 1 nobody has sorted yet and 1 your coordinator kept for later",
  );
  // With no coordinator, nobody sorts it, and it is counted in the same line.
  const alone = look(d);
  expect(theirsWords(alone.theirs.filter(({ theirs }) => theirs !== "kept"))).toBe(
    "Show 1 from agents that nobody has sorted yet",
  );
  expect(theirsWords(page.theirs.filter(({ theirs }) => theirs === "sorting"))).toBe(
    "Show 1 from agents that your coordinator hasn't sorted yet",
  );
  expect(theirsWords([])).toBeUndefined();
  const words = page.theirs.map(ideaWords).map(({ from }) => from);
  expect(words).toContain("from Builder, your coordinator kept it for later");
  expect(page.ideas.map(ideaWords)).toContainEqual({ at: "No project yet", from: "from you" });
  // Ideas with no project are left out with a choice of projects.
  expect(titles(look(d).ideas)).not.toContain("A weather station");
});

test("an empty project has four empty columns and nothing else (B132, B152)", () => {
  const d = new IdeaDesk(now);
  const page = look(d);
  expect(page).toEqual({ cards: [], ideas: [], theirs: [], loose: [], without: [] });
  expect(columnsOf(page.cards, names).map(({ name }) => name)).toEqual([
    "Now",
    "Next",
    "Later",
    "Done",
  ]);
});

test("a lane of the owner's own shows while an epic is in it, and one that is gone is Later (B132)", () => {
  const d = new IdeaDesk(now);
  const someday = "6b0f7a3e-6a0c-4e0e-9a51-0a1f6b1c2d3e";
  epic(d, "Sound", { lane: someday });
  const own = [...lanes, { id: someday, name: "Someday" }] as typeof lanes;
  const page = look(d, { lanes: own });
  const columns = columnsOf(page.cards, { lanes: own, stages });
  expect(columns.map(({ name, cards }) => [name, cards.length])).toEqual([
    ["Now", 0],
    ["Next", 0],
    ["Later", 0],
    ["Someday", 1],
    ["Done", 0],
  ]);
  expect(card(look(d), "Sound").column).toBe("Later");
});

test("Hub's Done column goes by what it is, and a lane of the owner's own can be called so (B152)", () => {
  const d = new IdeaDesk(now);
  const theirs = "6b0f7a3e-6a0c-4e0e-9a51-0a1f6b1c2d3e";
  epic(d, "Sound", { lane: theirs });
  const box = epic(d, "Box", { lane: "Now" });
  d.move(box, "Done");
  const own = [...lanes, { id: theirs, name: "Done" }] as typeof lanes;
  const said = stages.map((one) => (one.id === "Done" ? { ...one, name: "Shipped" } : one));
  const page = look(d, { lanes: own });
  const at = (names: Parameters<typeof columnsOf>[1]) => columnsOf(page.cards, names).slice(3);
  expect(at({ lanes: own, stages })).toMatchObject([
    { id: theirs, is: "lane", name: "Done", cards: [{ title: "Sound" }] },
    { id: doneHere, is: "done", name: "Done", cards: [{ title: "Box" }] },
  ]);
  // It is called what the owner calls that status.
  expect(at({ lanes: own, stages: said }).map(({ name }) => name)).toEqual(["Done", "Shipped"]);
  // Put in their lane an epic is only moved.
  const put = ahead(page, new Map([[pictureId(d.p, box), { to: "epic", lane: theirs }]]));
  expect(card(put, "Box").column).toBe(theirs);
  expect(
    card(ahead(page, new Map([[pictureId(d.p, epicAt(d, "Sound")), { to: "done" }]])), "Sound")
      .column,
  ).toBe(doneHere);
});

test("what the owner drops shows at once, before it is saved and after (B132)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Next" });
  const [one, two] = ["A second filter", "A cheaper knob"].map((title) => d.idea(title));
  if (!one || !two) throw Error("No ideas");
  const page = look(d);
  const id = (of: string) => pictureId(d.p, of);
  const doing = new Map<string, Doing>([
    [id(sound), { to: "epic", lane: "Now" }],
    [id(one), { to: "epic", lane: "Later" }],
    [id(two), { to: "issue", epic: sound }],
  ]);
  const then = ahead(page, doing);
  expect(then.cards.map(({ title, column }) => [title, column])).toEqual([
    ["Sound", "Now"],
    ["A second filter", "Later"],
  ]);
  expect(card(page, "Sound").total).toBe(0);
  expect(card(then, "Sound").total).toBe(1);
  expect(then.theirs).toEqual([]);
  expect(ahead(page, new Map([[id(one), { to: "away" }]])).theirs).toHaveLength(1);
  // Once it is saved, saying it again changes nothing.
  d.decide(one, { outcome: "accept", kind: "Epic", lane: "Later" }, 1, "");
  d.decide(two, { outcome: "accept", under: sound }, 2, "");
  d.act({ type: "edit", id: sound, fields: { kind: "Epic", title: "Sound", lane: "Now" } }, 3);
  const saved = look(d);
  expect(ahead(saved, doing)).toEqual(saved);
});

test("the choice of projects says what it leaves out and how much of that waits (W21, B132)", () => {
  const of = {} as Picture["cards"][number]["project"];
  const row = (waits: number, project: typeof of | undefined = of) => ({ waits, project });
  const rest = (more: object) =>
    leftOutHere({ cards: [], ideas: [], loose: [], without: [], ...more } as unknown as Picture);
  expect(rest({ cards: [row(1), row(0)] })).toBe(
    "2 more in other projects, and 1 of them is waiting for you",
  );
  expect(rest({ cards: [row(2)] })).toBe("1 more in another project, and it's waiting for you");
  expect(rest({ cards: [row(0)], ideas: [{ title: "Plant shelf" }] })).toBe(
    "1 more in another project and 1 without a project",
  );
  expect(rest({})).toBe("");

  // Issues and requirements that stand on no card are left out as well, and can wait for the owner.
  const d = new IdeaDesk(now);
  const order = d.issue("Order the case");
  d.issue("Draw the panel");
  d.need("Last a day");
  d.claim(order, -8);
  d.ask(order, "Metal or plastic?", -7, true);
  const page = look(d);
  expect(page.loose.map(({ title, waits }) => [title, waits])).toEqual([
    ["Order the case", 1],
    ["Draw the panel", 0],
  ]);
  expect(leftOutHere(page)).toBe("3 more in other projects, and 1 of them is waiting for you");
});

test("an idea is counted by its own card and not on the epic it is in (B132)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const inIt = { fields: { parent: sound } };
  const voice = d.idea("A second voice", "", inIt);
  d.decide(voice, { leave: true, note: "worth keeping" });
  // A kept one can hold a question as well.
  const echo = d.idea("Tape echo", "", { agent: "", minutes: -90, ...inIt });
  d.ask(echo, "Which tape?", -5);
  d.decide(echo, { outcome: "park" }, -4, "");
  d.bug("The knob squeaks", "", inIt);
  const page = look(d);
  expect(page.ideas.map(({ title, waits }) => [title, !!waits])).toEqual([
    ["A second voice", true],
    ["Tape echo", true],
  ]);
  // The bug has no card of its own, so it counts on this one.
  expect(card(page, "Sound")).toMatchObject({ waits: 1, total: 0, unplanned: 3 });
  expect(doneWords(card(page, "Sound"))).toBe("Nothing planned yet");
});

test("what the owner did shows at once while they read, and what an agent did waits (W21, B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const doing: PictureFrom["doing"] = new Map();
  const from = (more: Partial<PictureFrom> = {}): PictureFrom => ({
    projects: [d.p],
    choice: new Set(),
    entries: [...d.entries],
    needs: [],
    triage: triageRows([d.p], { standard: goesBy(), there: [] }),
    moves: [],
    lanes,
    stages,
    doing,
    ...more,
  });
  const had = from();
  d.idea("A second voice");
  await d.loose("Desk lamp", "Warm light", "Scout");
  expect(showsAtOnce(had, from())).toBe(false);
  // The same choice is the same, whatever holds it.
  expect(showsAtOnce(had, from({ choice: new Set() }))).toBe(false);
  expect(showsAtOnce(had, from({ choice: new Set([d.p.id]) }))).toBe(true);
  expect(showsAtOnce(had, from({ doing: new Map([[sound, { to: "away" }]]) }))).toBe(true);
  // The first read of the journal is nothing that changed.
  expect(showsAtOnce(from({ entries: undefined }), from())).toBe(true);
  const then = from();
  d.change(sound, { lane: "Next" }, 1);
  expect(showsAtOnce(then, from())).toBe(true);
  const free = from();
  await d.loose("Plant shelf");
  expect(showsAtOnce(free, from())).toBe(true);
  // A project they made meanwhile is no change to one that is drawn.
  expect(showsAtOnce(from({ projects: [] }), from())).toBe(false);
});

test("only what moves something is new, folded as the page is (W21, B132, B141)", () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const filter = d.issue("Tune the filter", { parent: sound });
  const order = d.issue("Order the case");
  const see = (more: Partial<PictureFolds> = {}) => {
    const from: PictureFrom = {
      projects: [d.p],
      choice: new Set(),
      needs: [],
      triage: triageRows([d.p], { standard: goesBy(), there: [] }),
      moves: [],
      lanes,
      stages,
      doing: new Map(),
    };
    const most = () => 30;
    const folds = { lists: new Map(), most, theirs: false, told: false };
    return placesOfPicture(pictureView(from), { ...folds, ...more }, from);
  };
  const open = { lists: new Map([["loose", 50]]), theirs: true };
  /** Whether it shows on the page as it is folded, and with everything open. */
  const shows = (what: () => unknown) => {
    const [folded, all] = [see(), see(open)];
    what();
    return [see() !== folded, see(open) !== all];
  };
  expect(shows(() => d.act({ type: "comment", id: filter, note: "Later" }, 1))).toEqual([
    false,
    false,
  ]);
  // Another name, and how far it is, move nothing.
  expect(shows(() => d.reword(filter, "Tune the low filter"))).toEqual([false, false]);
  expect(shows(() => d.reword(order, "Order two cases"))).toEqual([false, false]);
  expect(shows(() => d.move(filter, "Done"))).toEqual([false, false]);
  // The first from an agent brings the line that counts them, and another changes only its number.
  expect(shows(() => d.idea("A second voice"))).toEqual([true, true]);
  expect(shows(() => d.idea("A third voice"))).toEqual([false, true]);
  expect(shows(() => d.issue("Draw the panel"))).toEqual([false, true]);
  expect(shows(() => d.issue("Mind the gap", { parent: sound }))).toEqual([false, false]);
  // What a list hasn't shown yet moves nothing either.
  const [first, both] = [1, 2].map((n) => see({ lists: new Map([["loose", n]]) }));
  expect(first).not.toBe(both);
  // Nor does a card that comes after those that are drawn, but for the button with the rest.
  const cut = { most: () => 1 };
  const had = see(cut);
  epic(d, "Case", { lane: "Now" });
  const more = see(cut);
  expect(more).not.toBe(had);
  epic(d, "Paint", { lane: "Now" });
  expect(see(cut)).toBe(more);
});

test("everything stands where it was, and says what is so now (W21, B132, B141)", async () => {
  const d = new IdeaDesk(now);
  const sound = epic(d, "Sound", { lane: "Now" });
  const box = epic(d, "Box", { lane: "Next" });
  const paint = epic(d, "Paint", { lane: "Next" });
  const filter = d.issue("Tune the filter", { parent: sound });
  const hinge = d.issue("Print a hinge", { parent: sound });
  const order = d.issue("Order the case");
  const voice = d.idea("A second voice");
  d.decide(voice, { leave: true, note: "worth keeping" });
  const lamp = d.other.issue("Desk lamp");
  await d.loose("Plant shelf");
  const from = (projects = [d.p, d.other.p]): PictureFrom => ({
    ...{ projects, choice: new Set<string>(), entries: [...d.entries], needs: [], moves: [] },
    ...{
      triage: triageRows(projects, { standard: { review: undefined, now: +now }, there: [] }),
      ...names,
    },
    doing: new Map(),
  });
  const had = pictureView(from());
  const see = (projects?: Project[]) => {
    const is = from(projects);
    return pictureNow(had, pictureView(is), is);
  };
  const says = (rows: readonly ({ title: string } & Stands)[]) =>
    rows.map(({ title, gone, moved }) => [title, gone ? "gone" : (moved ?? "")]);
  expect(see()).toMatchObject({ cards: had.cards, loose: had.loose });

  d.change(sound, { title: "Sound and light", lane: "Later" }, 1, "Coordinator");
  d.change(filter, { stage: "Done" }, 1);
  d.change(hinge, { parent: box }, 2, "Coordinator");
  d.act({ type: "create", fields: { kind: "Issue", title: "New", parent: sound } } as never, 2);
  d.change(paint, { stage: "Done" }, 3);
  d.change(order, { parent: box, stage: "Doing" }, 3);
  d.decide(voice, { outcome: "accept" }, 4, "");
  const now2 = see([d.p]);
  expect(says(now2.cards)).toEqual([
    ["Sound and light", "Under Later now"],
    ["Box", ""],
    ["Paint", "Done now"],
  ]);
  expect(now2.cards[0]).toMatchObject({ column: "Now", lane: "Later", done: 1, total: 2 });
  expect(says(now2.loose)).toEqual([
    ["Desk lamp", "gone"],
    ["Order the case", "In an epic now"],
  ]);
  expect(says(now2.ideas).filter(([title]) => title === "A second voice")).toEqual([
    ["A second voice", "An issue now"],
  ]);
  // The heads count what is there now.
  const count = countsOf(pictureView(from([d.p])), false, +now);
  expect(["Next", doneHere].map((id) => count.columns.get(id))).toEqual([1, 1]);
  expect([count.loose, count.ideas]).toEqual([1, 1]);
  expect(lamp).toBeTruthy();
});

test("the goal is the first line of the brief that says something (B132)", () => {
  expect(goalOf({ brief: "\n# A small synth\nIt fits in a pocket" })).toBe("A small synth");
  expect(goalOf({ brief: "---\n- Fit in a pocket" })).toBe("Fit in a pocket");
  expect(goalOf({ brief: "  \n" })).toBeUndefined();
  // None of the marks of Markdown stay, and what is no text isn't a goal.
  for (const [brief, goal] of [
    ["---\n**Bold** goal", "Bold goal"],
    ["- [ ] do", "do"],
    ["1. First", "First"],
    ["> *Small* and `loud`", "Small and loud"],
    ["## A [small](https://example.test) synth ##", "A small synth"],
    ["![A logo](logo.png)\nA synth", "A synth"],
    ["<!-- draft -->\n<p>\nA synth", "A synth"],
    ["<!-- a draft\nof two lines -->\nA synth", "A synth"],
    ["__A__ _small_ synth_", "A small synth"],
    ["```\nA synth", "A synth"],
    ["-5 degrees, 3 * 4 and snake_case", "-5 degrees, 3 * 4 and snake_case"],
  ] as const)
    expect(goalOf({ brief }), brief).toBe(goal);
});
