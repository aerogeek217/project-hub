import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import {
  afterThat,
  type BacklogInput,
  backlogIds,
  backlogOf,
  barWords,
  farWords,
  laterWords,
  orderChanged,
  placeIssue,
} from "../packages/core/backlog";
import type { SessionHold } from "../packages/core/harness";
import {
  askRow,
  type BoardInput,
  freshFilters,
  issueBoard,
  moveIssue,
  opensOn,
  reopenAsks,
} from "../packages/core/issuesBoard";
import {
  countWords,
  epicChoices,
  type Filters,
  firstSort,
  type IssuesInput,
  isFiltered,
  issueList,
  issueRows,
  type Listed,
  letThrough,
  noFilters,
  noteOf,
  openCount,
  ownerId,
  placeName,
  type SortBy,
  settled,
  sortOn,
  typeOption,
  whoIn,
  whoWords,
} from "../packages/core/issuesPage";
import {
  asksOf,
  type Drawn,
  drawnNext,
  type IssuesFrom,
  issuesAtOnce,
  issuesView,
  liveView,
  placesOfIssues,
} from "../packages/core/issuesView";
import { pictureId } from "../packages/core/picture";
import { withLabels } from "../packages/core/preferences";
import { openSaved, readSaved, type SavedIssues, withSaved } from "../packages/core/savedIssues";
import { Sends } from "../packages/core/sends";
import { waitsForCheck } from "../packages/core/settle";
import { namedTypes } from "../packages/core/typeName";
import { IdeaDesk } from "./fixtures/idea-desk";
import { undo } from "./fixtures/owner-writes";

/* Issues as a list, a board and a backlog (W21, H33, B133). Everything in it is made up. */

const now = new Date("2026-12-22T12:00:00.000Z");
/** What a note goes by: when it is, and who is there. */
const at = { standard: { review: undefined, now: now.getTime() }, there: undefined };
const prefs = withLabels(defaults(), []);
const all: ReadonlySet<string> = new Set();
const only = (...projects: Project[]) => new Set(projects.map(({ id }) => id));
type Ask = Partial<Omit<IssuesInput, "filters">> & { filters?: Partial<Filters> };
const ask = (d: IdeaDesk, { filters, ...more }: Ask = {}): IssuesInput => ({
  projects: d.projects(),
  choice: all,
  steps: false,
  stages: prefs.stages,
  priorities: prefs.priorities,
  today: "2026-12-22",
  ...more,
  filters: { ...noFilters, ...filters },
});
const list = (d: IdeaDesk, more: Ask = {}, sort = firstSort) => issueList(ask(d, more), sort);
const titles = (rows: readonly { item: { title: string } }[]) => rows.map(({ item }) => item.title);
const row = (d: IdeaDesk, id: string) => {
  const p = d.projects().find((one) => issueRows(one).has(id));
  const found = p && issueRows(p).get(id);
  if (!found) throw Error("No such issue");
  return found;
};
/** One of every kind, some of them done, dropped or somebody's. */
function some(d: IdeaDesk) {
  const sound = d.issue("Sound", { kind: "Epic" });
  const filter = d.issue("Tune the filter", { parent: sound, priority: "High" });
  const panel = d.issue("Draw the panel", { due: "2026-12-20" });
  const jack = d.issue("Wire the jack", { dependencies: [filter] });
  d.claim(filter, -20);
  const step = d.task(filter, "Read the datasheet", -19);
  const squeak = d.bug("The knob squeaks");
  d.decide(squeak, { outcome: "accept" }, -15, "");
  const fresh = d.bug("The cable is loose", "", { minutes: -14 });
  const echo = d.idea("Tape echo", "", { agent: "", minutes: -13 });
  d.decide(echo, { outcome: "park" }, -12, "");
  const fan = d.issue("Add a fan");
  d.act({ type: "dismiss", id: fan }, -11);
  const done = d.issue("Order the case");
  d.change(done, { stage: "Done" }, -10);
  return { sound, filter, panel, jack, step, squeak, fresh, echo, fan, done };
}

test("tasks and bugs that aren't done show first, the last changed on top (W21, B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  const { rows, count, steps, left, asked } = list(d);
  expect(titles(rows)).toEqual([
    "The cable is loose",
    "The knob squeaks",
    "Tune the filter",
    "Draw the panel",
    "Wire the jack",
  ]);
  expect({ count, steps, left, asked }).toEqual({
    count: 5,
    steps: 0,
    left: { others: 0, none: 0 },
    asked: undefined,
  });
  // One nobody has sorted yet has no status to go by.
  expect(rows[0]?.away).toBe("New");
});

test("type, status, who and words each narrow it down (B133)", () => {
  const d = new IdeaDesk(now);
  const { filter, sound } = some(d);
  const of = (filters: Partial<Filters>) => titles(list(d, { filters }).rows).sort();
  expect(of({ type: "Issue" })).toEqual(["Draw the panel", "Tune the filter", "Wire the jack"]);
  expect(of({ type: "bug" })).toEqual(["The cable is loose", "The knob squeaks"]);
  expect(of({ type: "Epic" })).toEqual(["Sound"]);
  expect(of({ type: "idea" })).toEqual(["Tape echo"]);
  expect(of({ type: "all" })).toHaveLength(7);
  // An epic has no status but when it comes, or that it is done (B152).
  const { lanes } = prefs;
  const when = (status: string, type = "Epic") =>
    titles(list(d, { lanes, filters: { type, status } }).rows);
  expect([when("Now"), when("Later"), when("To do"), when("To do", "all")]).toEqual([
    ["Sound"],
    [],
    [],
    ["The knob squeaks", "Draw the panel", "Wire the jack"],
  ]);
  d.change(sound, { stage: "Done" });
  expect([when("Now"), when("Done")]).toEqual([[], ["Sound"]]);
  d.change(sound, { stage: "Doing" });
  expect(when("Now")).toEqual(["Sound"]);
  expect(placeName(row(d, sound), prefs)).toBe("Now");
  expect(of({ status: "Done" })).toEqual(["Order the case"]);
  expect(of({ status: "Doing" })).toEqual(["Tune the filter"]);
  expect(of({ status: "To do" })).toEqual(["Draw the panel", "The knob squeaks", "Wire the jack"]);
  expect(of({ status: "triage" })).toEqual(["The cable is loose"]);
  expect(of({ status: "blocked" })).toEqual(["Wire the jack"]);
  expect(of({ status: "overdue" })).toEqual(["Draw the panel"]);
  // What was dropped shows only when every status does.
  expect(of({ status: "any" })).toContain("Add a fan");
  expect(of({ who: "Agent:Builder" })).toEqual(["Tune the filter"]);
  expect(of({ who: "nobody" })).not.toContain("Tune the filter");
  d.act({ type: "hold", id: filter, reason: "Not now" }, -5);
  expect(of({ status: "held" })).toEqual(["Tune the filter"]);
  // Words can stand in any order, and part of a key is one of them.
  expect(of({ words: " the DRAW" })).toEqual(["Draw the panel"]);
  expect(of({ words: "sy-4 jack" })).toEqual(["Wire the jack"]);
});

test("words find what the description says too, and the row says so (W21, B133)", () => {
  const d = new IdeaDesk(now);
  const jack = d.issue("Wire the jack", {
    description: "The **Rotary** switch stands beside it. See SY-3.",
    dependencies: [d.issue("Tune the filter", { description: "Tune it by ear." })],
  });
  d.issue("Turn the rotary knob", { description: "It is rotary." });
  const of = (words: string) =>
    list(d, { filters: { words } })
      .rows.map((one) => [one.item.title, noteOf(one, at)?.text, one.inText])
      .sort();
  // One that has it in its title says nothing about where it was found.
  expect(of("rotary")).toEqual([
    ["Turn the rotary knob", undefined, undefined],
    ["Wire the jack", "Blocked by SY-1", true],
  ]);
  // Some words can stand in the title and the others in the description.
  expect(of("jack switch")).toEqual([["Wire the jack", "Blocked by SY-1", true]]);
  expect(of("tune")).toEqual([["Tune the filter", undefined, undefined]]);
  // A whole number still means that issue alone.
  expect(of("sy-3")).toEqual([["Turn the rotary knob", undefined, undefined]]);
  // The board finds the same, and what is found is no part of the row itself.
  const board = issueBoard({
    ...ask(d, { filters: { words: "switch" } }),
    now: +now,
    doing: new Map(),
  });
  expect(
    board.columns.flatMap(({ cards }) => cards).map((card) => [card.item.id, card.inText]),
  ).toEqual([[jack, true]]);
  expect(row(d, jack).inText).toBeUndefined();
  // Once the description says something else, it is found by that.
  d.change(jack, { description: "The slider stands beside it." }, 0);
  expect(of("switch")).toEqual([]);
  expect(of("slider")).toHaveLength(1);
});

test("who has an issue is the owner, an agent or nobody, and who did it once it was sent (B133)", () => {
  const d = new IdeaDesk(now);
  const mine = d.issue("Mine");
  d.act({ type: "claim", id: mine, worker: { kind: "Human", name: "Owner" } }, -30);
  const sent = d.issue("Sent off");
  d.deliver(sent, -20);
  const free = d.issue("Free");
  expect([mine, sent, free].map((id) => whoWords(row(d, id).who))).toEqual([
    "You",
    "Builder",
    "Unassigned",
  ]);
  expect(whoIn(d.projects())).toEqual([{ id: "Agent:Builder", name: "Builder" }]);
  expect(titles(list(d, { filters: { who: ownerId } }).rows)).toEqual(["Mine"]);
  expect(noteOf(row(d, sent), at)).toEqual({ text: "Waiting for you", wait: true });
});

test("an issue nobody has is with the agent that works on something of its own for it (H34, B133)", () => {
  const d = new IdeaDesk(now);
  const free = d.issue("Free");
  const step = d.task(free, "Read the datasheet", -99);
  const next = d.task(free, "Measure it", -98);
  const who = () => whoWords(row(d, free).who);
  expect(who()).toBe("Unassigned");
  d.claim(step, -80);
  expect(who()).toBe("Builder");
  expect(titles(list(d, { filters: { who: "Agent:Builder" } }).rows)).toEqual(["Free"]);
  expect(list(d, { filters: { who: "nobody" } }).rows).toEqual([]);
  // The one that was taken up last counts, and none that is done.
  const scout = { kind: "Agent", name: "Scout" } as const;
  d.act({ type: "claim", id: next, worker: scout }, -60, "Scout");
  expect(who()).toBe("Scout");
  d.change(next, { stage: "Done" }, -5);
  expect(who()).toBe("Builder");
  d.change(step, { stage: "Done" }, -4);
  expect(who()).toBe("Unassigned");
});

test("the choice of projects narrows it down, and it says how much that leaves out (W21, B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  d.other.issue("Hear stations at night");
  d.other.issue("Find a knob");
  const { rows, left } = list(d, { choice: only(d.p) });
  expect(rows).toHaveLength(5);
  expect(left).toEqual({ others: 2, none: 0 });
  // Only of what the filters would show.
  expect(list(d, { choice: only(d.p), filters: { words: "knob" } }).left.others).toBe(1);
});

test("a key finds its issue, and one line says why the filters hide it (B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  const night = d.other.issue("Hear stations at night");
  const asked = (words: string, more: Ask = {}) =>
    list(d, { ...more, filters: { ...more.filters, words } }).asked;
  // Exactly that one, and not SY-10 or later.
  for (let n = 0; n < 12; n++) d.issue(`Spare part ${n}`);
  expect(titles(list(d, { filters: { words: "sy-2" } }).rows)).toEqual(["Tune the filter"]);
  expect(asked("SY-10")).toMatchObject({
    text: "SY-10 is done, so the filters leave it out.",
    row: { key: "SY-10" },
  });
  expect(asked("SY-9")?.text).toBe("SY-9 won't be done, so the filters leave it out.");
  expect(asked("SY-1")?.text).toBe("SY-1 is an epic, so the filters leave it out.");
  expect(asked("SY-8")?.text).toBe("SY-8 is an idea, so the filters leave it out.");
  expect(asked("SY-5")?.text).toBe("SY-5 is an agent subtask, and those are hidden.");
  expect(asked("SY-2", { filters: { status: "To do" } })?.text).toBe(
    "SY-2 has the status In progress, so the filters leave it out.",
  );
  expect(asked("SY-2", { filters: { who: "nobody" } })?.text).toBe(
    "SY-2 is with Builder, so the filters leave it out.",
  );
  expect(asked("SY-3", { filters: { who: ownerId } })?.text).toBe(
    "SY-3 is unassigned, so the filters leave it out.",
  );
  expect(asked("RA-1", { choice: only(d.p) })?.text).toBe(
    "RA-1 is in Radio, which you haven't picked at the top.",
  );
  expect(asked("SY-99")).toEqual({ text: "There's no issue SY-99." });
  // Asked for, it shows with all else as it was.
  const shown = row(d, night).id;
  const there = list(d, { choice: only(d.p), shown, filters: { words: "RA-1" } });
  expect(titles(there.rows)).toEqual(["Hear stations at night"]);
  expect(there.asked).toBeUndefined();
});

test("words say how many more have them, and what shows those (B133)", () => {
  const d = new IdeaDesk(now);
  const { filter, done } = some(d);
  const hidden = (filters: Partial<Filters>, more: Ask = {}) =>
    list(d, { ...more, filters }).hidden;
  // Nothing is looked for, or nothing else has it.
  expect(hidden({})).toBeUndefined();
  expect(hidden({ words: "squeaks" })).toBeUndefined();
  expect(hidden({ words: "case" })).toEqual({
    text: "1 issue has this word, but the filters leave it out.",
    one: true,
    show: {
      list: false,
      steps: false,
      filters: { type: "work", status: "any", who: "anyone", epic: "any", words: "case" },
    },
  });
  // The idea, what is done and the agent's own.
  const wide = hidden({ words: "e" });
  expect(wide?.text).toBe("3 more have this word, but the filters leave them out.");
  expect(wide?.show).toMatchObject({ steps: true, filters: { type: "all", status: "any" } });
  const all = list(d, { steps: true, filters: wide?.show?.filters ?? {} });
  expect(all.count).toBe(list(d, { filters: { words: "e" } }).count + 3);
  expect(all.hidden).toBeUndefined();
  expect(hidden({ words: "tune the", who: "nobody" })?.text).toBe(
    "1 issue has these words, but the filters leave it out.",
  );
  expect(hidden({ words: "tune the", who: "nobody" })?.show?.filters.who).toBe("anyone");
  // Another project that isn't chosen has a line of its own.
  d.other.issue("Tune the dial", { stage: "Done" });
  expect(hidden({ words: "tune the" })?.text).toMatch(/^1 more has/);
  expect(hidden({ words: "tune the" }, { choice: only(d.p) })).toBeUndefined();
  // On the board what has no card shows in the list, and what only somebody has stays there.
  const onBoard = (filters: Partial<Filters>) => board(d, { filters }).hidden?.show;
  expect(onBoard({ words: "loose" })).toMatchObject({
    list: true,
    filters: { type: "work", status: "any" },
  });
  // An idea is in the column of ideas, so nothing is hidden there (B153).
  expect(hidden({ words: "echo" })?.one).toBe(true);
  expect(onBoard({ words: "echo" })).toBeUndefined();
  expect(onBoard({ words: "tune the filter", who: "nobody" })).toMatchObject({
    list: false,
    filters: { who: "anyone", type: "work" },
  });
  expect(row(d, filter).open && !row(d, done).open).toBe(true);
});

test("a number on its own finds the issues that have it (B133)", () => {
  const d = new IdeaDesk(now);
  for (let n = 1; n <= 12; n++) d.issue(`Part ${String.fromCharCode(96 + n)}`);
  d.issue("Solder the 4066");
  d.issue("Two of 2");
  d.other.issue("Hear stations");
  d.other.issue("Tune in");
  const keys = (words: string) =>
    list(d, { filters: { words } })
      .rows.map(({ key }) => key)
      .sort();
  expect(keys("2")).toEqual(["RA-2", "SY-14", "SY-2"]);
  expect(keys("#12")).toEqual(["SY-12"]);
  // One that no issue has is a word like any other.
  expect(keys("4066")).toEqual(["SY-13"]);
  const [, second] = [...issueRows(d.p).keys()];
  d.change(second ?? "", { stage: "Done" }, -1);
  expect(list(d, { filters: { words: "2" } }).hidden?.text).toBe(
    "1 more has this number, but the filters leave it out.",
  );
});

test("the list, the project page and a link count the same issues (B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  const shown = list(d, { choice: only(d.p) });
  expect(shown.count).toBe(5);
  expect(openCount(d.p)).toBe(5);
  expect(openCount(d.other.p)).toBe(0);
  // The board counts the new bugs that the list shows after a press on its line.
  d.bug("The knobs stick");
  for (const filters of [{}, { words: "knobs" }, { words: "zither" }, { who: "nobody" }] as const) {
    const narrow = freshFilters({ ...noFilters, ...filters });
    expect(board(d, { filters }).fresh ?? 0, JSON.stringify(filters)).toBe(
      list(d, { filters: narrow }).count,
    );
  }
  expect(board(d, { filters: { words: "knobs" } }).fresh).toBe(1);
  expect(board(d, { filters: { who: "Agent:Builder" } }).fresh).toBeUndefined();
});

test("a status the owner took out of Settings leaves its issues under the one it was made from (B133)", () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Tune the filter");
  d.change(id, { stage: "Doing", stageId: crypto.randomUUID() }, -5);
  expect(titles(list(d, { filters: { status: "Doing" } }).rows)).toEqual(["Tune the filter"]);
  expect(cards(d)["In progress"]).toEqual(["Tune the filter"]);
});

test("a click on a head sorts, and another one turns it round (B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  const by = (...clicks: SortBy[]) => titles(list(d, {}, clicks.reduce(sortOn, firstSort)).rows);
  expect(by("title")).toEqual([...by("title")].sort());
  expect(by("title", "title")).toEqual([...by("title")].reverse());
  expect(by("priority")[0]).toBe("Tune the filter");
  expect(by("status").at(0)).not.toBe("Tune the filter");
  // One without a status comes after those that have one.
  expect(by("status").at(-1)).toBe("The cable is loose");
  expect(by("key")).toEqual([
    "Tune the filter",
    "Draw the panel",
    "Wire the jack",
    "The knob squeaks",
    "The cable is loose",
  ]);
  expect(by("who")[0]).toBe("Tune the filter");
  expect(by("who", "who")[0]).toBe("Tune the filter");
  expect(by("title", "changed")).toEqual(titles(list(d).rows));
});

test("an agent's own issue stands under the owner's it belongs to (H34, B133)", () => {
  const d = new IdeaDesk(now);
  const { filter, step } = some(d);
  const shown = list(d, { steps: true });
  const at = titles(shown.rows).indexOf("Tune the filter");
  expect(titles(shown.rows)[at + 1]).toBe("Read the datasheet");
  expect(shown.rows[at + 1]?.under).toBe(filter);
  expect(shown).toMatchObject({ count: 6, steps: 1 });
  // Where only the agent's fits, the owner's is there for it to stand under, and isn't counted.
  d.change(step, { stage: "Done" }, -5);
  const done = list(d, { steps: true, filters: { status: "Done", words: "datasheet" } });
  expect(done.rows.map(({ item, context }) => [item.title, !!context])).toEqual([
    ["Tune the filter", true],
    ["Read the datasheet", false],
  ]);
  expect(done).toMatchObject({ count: 1, steps: 1 });
});

test("the count says what it counts (B133)", () => {
  const words = (n: number, type = "work", steps = 0) => countWords(n, steps, type, prefs.kinds);
  expect(words(0)).toBe("0 issues");
  expect(words(1)).toBe("1 issue");
  expect(words(12)).toBe("12 issues");
  expect(words(1, "bug")).toBe("1 bug");
  expect(words(2, "Issue")).toBe("2 tasks");
  expect(words(2, "idea")).toBe("2 ideas");
  expect(words(5, "work", 2)).toBe("5 issues, 2 of them agent subtasks");
  expect(words(1, "work", 1)).toBe("1 issue, an agent subtask");
  const own = [...prefs.kinds, { id: "x", name: "Chore", color: "#000000", semantic: "Issue" }];
  expect(countWords(2, 0, "x", own)).toBe("2 issues");
  expect(own.map(typeOption)).toEqual(["Epics", "Milestones", "Tasks", "Subtasks", "Chore"]);
});

test('the stored type "Issue" reads Task, unless the owner named it (W21, B133)', () => {
  const names = (kinds: typeof prefs.kinds) => namedTypes(kinds).map(({ name }) => name);
  expect(names(defaults().kinds)).toEqual(["Epic", "Milestone", "Task", "Subtask"]);
  const mine = defaults().kinds.map((one) =>
    one.id === "Issue" ? { ...one, name: "Story" } : one,
  );
  expect(names(mine)).toContain("Story");
  const both = [
    ...defaults().kinds,
    { id: "x", name: "Task", color: "#000000", semantic: "Issue" },
  ];
  expect(names(both)).toContain("Issue");
});

test("clearing the filters is there only while one is set (B133)", () => {
  expect(isFiltered(noFilters, false)).toBe(false);
  expect(isFiltered({ ...noFilters, words: "  " }, false)).toBe(false);
  expect(isFiltered({ ...noFilters, words: "jack" }, true)).toBe(true);
  // The board has a column for each status and no ideas, so neither narrows it down.
  expect(isFiltered({ ...noFilters, status: "Done", type: "idea" }, true)).toBe(false);
  expect(isFiltered({ ...noFilters, status: "Done" }, false)).toBe(true);
});

test("a row the owner changed keeps its place, and an agent's new one waits (W21, B133)", () => {
  const d = new IdeaDesk(now);
  const { panel } = some(d);
  const had = list(d).rows;
  d.change(panel, { stage: "Done" }, 1);
  const mine = d.issue("Write the manual");
  const theirs = d.bug("The lamp flickers", "", { minutes: 2 });
  const after = settled(had, list(d).rows, d.projects());
  expect(titles(after.rows).filter((one) => one !== "Write the manual")).toEqual(titles(had));
  expect(after.rows.find((one) => one.item.id === panel)?.item.stage).toBe("Done");
  expect(after.rows.some((one: Listed) => one.item.id === mine)).toBe(true);
  expect(after.rows.some((one: Listed) => one.item.id === theirs)).toBe(false);
  expect(after.more).toBe(true);
  // Sorted anew it is gone, and the agent's is there.
  expect(titles(list(d).rows)).not.toContain("Draw the panel");
  expect(titles(list(d).rows)[0]).toBe("The lamp flickers");
});

/* The board */
const board = (d: IdeaDesk, more: Ask & Partial<Pick<BoardInput, "doing">> = {}) => {
  const { doing = new Map(), ...rest } = more;
  return issueBoard({ ...ask(d, rest), now: now.getTime(), doing });
};
const cards = (d: IdeaDesk, more: Parameters<typeof board>[1] = {}) =>
  Object.fromEntries(board(d, more).columns.map(({ name, cards }) => [name, titles(cards)]));

test("the board has a column for each status, with what agents take first on top (B133)", () => {
  const d = new IdeaDesk(now);
  const { filter, jack } = some(d);
  d.act({ type: "order", ids: [jack] }, -4);
  expect(cards(d)).toEqual({
    "To do": ["Wire the jack", "Draw the panel", "The knob squeaks"],
    "In progress": ["Tune the filter"],
    Review: [],
    Done: ["Order the case"],
  });
  // One nobody has sorted yet has no column, which the board says.
  expect(board(d).fresh).toBe(1);
  // Epics have columns of their own, so asked for here they are the issues instead (B152).
  expect(cards(d, { filters: { type: "Epic" } })).toEqual(cards(d));
  expect(cards(d, { filters: { type: "idea" } })["To do"]).toHaveLength(3);
  // A card the owner has dropped stands where it was dropped while Hub saves it.
  const doing = new Map([[row(d, filter).id, "Review"]]);
  expect(cards(d, { doing }).Review).toEqual(["Tune the filter"]);
  expect(cards(d, { steps: true })["To do"]).toContain("Read the datasheet");
});

test("a board with room for one status opens where something waits for the owner (B133)", () => {
  const d = new IdeaDesk(now);
  const none = new Map<string, string>();
  const name = (asks: ReadonlyMap<string, string> = none, more: Ask = {}) => {
    const drawn = board(d, more);
    return drawn.columns.find(({ id }) => id === opensOn(drawn, asks, at))?.name;
  };
  expect(name()).toBeUndefined();
  d.issue("Paint it", { stage: "Done" });
  expect(name()).toBe("Done");
  const filter = d.issue("Tune the filter");
  d.claim(filter, -9);
  expect(name()).toBe("In progress");
  const panel = d.issue("Draw the panel");
  expect(name()).toBe("To do");
  // What an agent's session asks of the owner counts as well.
  expect(name(new Map([[row(d, filter).id, "Asks to use a tool"]]))).toBe("In progress");
  d.deliver(panel, -4);
  d.issue("Wire the jack");
  expect(name()).toBe("Review");
  expect(name(none, { filters: { words: "jack" } })).toBe("To do");
});
test("the board shows what was done in the last 7 days, and counts the rest (B133)", () => {
  const d = new IdeaDesk(now);
  const day = 24 * 60;
  d.issue("Paint it", { stage: "Done" });
  const old = d.issue("Buy the wood");
  d.change(old, { stage: "Done" }, 1);
  const board = (days: number) =>
    issueBoard({
      ...ask(d),
      now: now.getTime() + days * day * 60_000,
      doing: new Map(),
    }).columns.at(-1);
  expect(board(0)).toMatchObject({ older: 0, done: true });
  expect(board(6.9)?.cards).toHaveLength(1);
  expect(board(6.9)?.older).toBe(1);
  expect(board(8)).toMatchObject({ older: 2, cards: [] });
});

/** The owner's writes, by the rules every write to the store follows. */
function writes(d: IdeaDesk) {
  const words = ({ reason }: Extract<WorkResult, { ok: false }>) => `Refused: ${reason}`;
  return new Sends(d.p, {
    submit: async (p, action, requestId) =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: () => {},
    words,
  });
}
const stage = (name: string) => {
  const found = prefs.stages.find((one) => one.name === name);
  if (!found) throw Error("No such status");
  return found;
};

test("a move writes what the status in the panel writes, and can be taken back (B133)", async () => {
  const d = new IdeaDesk(now);
  const { jack, panel } = some(d);
  const moved = await moveIssue(writes(d), d.p, panel, stage("In progress"), prefs, {
    from: "To do",
  });
  expect(moved).toMatchObject({ ok: true, text: "Moved SY-3 to In progress.", undo: "To do" });
  expect(d.item(panel).stage).toBe("Doing");
  expect(d.p.history.at(-1)).toMatchObject({ actor: "Owner", work: { type: "edit" } });
  const back = await moveIssue(writes(d), d.p, panel, stage("To do"), prefs, {
    from: "Doing",
    back: true,
  });
  expect(back.text).toBe("Undone. SY-3 is back in To do.");
  expect(back.undo).toBeUndefined();
  // What the store refuses stays where it is, and says why.
  const stuck = await moveIssue(writes(d), d.p, jack, stage("In progress"), prefs, {
    from: "To do",
  });
  expect(stuck).toMatchObject({ ok: false, text: "Refused: blocked" });
  expect(d.item(jack).stage).toBe("To do");
});

test("a move never takes work from an agent that has it (B133)", async () => {
  const d = new IdeaDesk(new Date());
  const filter = d.issue("Tune the filter");
  d.claim(filter, -5);
  const moved = await moveIssue(writes(d), d.p, filter, stage("To do"), prefs, { from: "Doing" });
  expect(moved).toMatchObject({
    ok: false,
    text: "Nothing was saved, because Builder is working on SY-1 right now. Wait until Builder is done, or open SY-1 and take over first.",
  });
  expect(d.item(filter)).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
});

/** Work in Review, by whom it waits for. */
const sent: Record<string, (d: IdeaDesk) => string> = {
  "the owner": (d) => {
    const id = d.issue("Tune the filter");
    d.deliver(id, -20);
    return id;
  },
  "a coordinator": (d) => {
    d.connect();
    d.delegate();
    const id = d.issue("Tune the filter");
    d.deliver(id, -20);
    return id;
  },
  "another agent": (d) => {
    const id = d.issue("Tune the filter", { reviewer: { kind: "Agent", name: "Scout" } });
    d.deliver(id, -20);
    return id;
  },
  // By hand, or from before there were requests, so nothing says who should check it.
  "nobody by name": (d) => {
    const id = d.issue("Tune the filter");
    const worker = { kind: "Agent" as const, name: "Builder" };
    d.act({ type: "claim", id, worker }, -60, "Builder");
    d.change(id, { stage: "Review" }, -50, "Builder");
    // Another status that means Review leaves it an agent's.
    d.change(id, { stage: "Review", stageId: crypto.randomUUID() }, -15);
    d.change(id, { stage: "Review", stageId: undefined }, -10);
    return id;
  },
};
for (const [who, send] of Object.entries(sent))
  test(`no move ends the check that waits for ${who} (H33, B133)`, async () => {
    for (const to of ["Done", "In progress", "To do"]) {
      const d = new IdeaDesk(now);
      const id = send(d);
      const { revision } = d.p;
      expect(waitsForCheck(d.p, d.item(id))).toBe(true);
      const moved = await moveIssue(writes(d), d.p, id, stage(to), prefs, { from: "Review" });
      expect(moved, to).toMatchObject({ ok: false, check: true });
      expect(d.p.revision).toBe(revision);
      expect(askRow(d.p, d.item(id)) === undefined).toBe(who === "nobody by name");
    }
  });

test("nobody waits on what the owner put in Review, so it moves like anything else (H33, B133)", async () => {
  const reviewers = [null, { kind: "Agent" as const, name: "Scout" }];
  for (const reviewer of reviewers)
    for (const to of ["Done", "In progress", "To do"]) {
      const d = new IdeaDesk(now);
      const id = d.issue("Tune the filter", { reviewer });
      d.change(id, { stage: "Review" }, -20);
      expect(waitsForCheck(d.p, d.item(id))).toBe(false);
      const moved = await moveIssue(writes(d), d.p, id, stage(to), prefs, { from: "Review" });
      const said = to === "Done" ? "You closed SY-1." : `Moved SY-1 to ${to}.`;
      expect(moved).toMatchObject({ ok: true, text: said });
      expect(d.item(id).stage).toBe(stage(to).id);
      // Done is an answer to it, which goes back as any other does (B166).
      if (to === "Done") {
        expect(moved.undo).toBeUndefined();
        const { text } = await undo(d, moved.ok ? moved.event : undefined);
        expect(text).toBe("Undone. SY-1 is back in Review.");
      } else {
        expect(moved.undo).toBe("Review");
        const back = { from: stage(to).id, back: true };
        expect(await moveIssue(writes(d), d.p, id, stage("Review"), prefs, back)).toMatchObject({
          ok: true,
          text: "Undone. SY-1 is back in Review.",
        });
      }
      expect(d.item(id).stage).toBe("Review");
      expect(waitsForCheck(d.p, d.item(id))).toBe(false);
    }
  // An agent sent it once, and the owner has put it there again since.
  const d = new IdeaDesk(now);
  const id = d.issue("Tune the filter");
  const request = d.deliver(id, -30);
  d.act({ type: "close", id, request }, -20);
  d.change(id, { stage: "Doing" }, -15);
  d.change(id, { stage: "Review" }, -10);
  expect(waitsForCheck(d.p, d.item(id))).toBe(false);
});

test("a check under a hold isn't in the Inbox, and no move ends it (B70, B133)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Tune the filter");
  d.deliver(id, -20);
  d.act({ type: "hold", id, reason: "The parts are late" }, -15);
  const moved = await moveIssue(writes(d), d.p, id, stage("In progress"), prefs, {
    from: "Review",
  });
  expect(moved).toMatchObject({ ok: false, check: true });
  expect(askRow(d.p, d.item(id))).toBeUndefined();
});

test("what an agent sent while the owner dragged it waits for its check (H33, B133)", async () => {
  const d = new IdeaDesk(now);
  const jack = d.issue("Wire the jack");
  d.act({ type: "claim", id: jack, worker: { kind: "Agent", name: "Builder" } }, -10, "Builder");
  const seen = d.p;
  d.act({ type: "review", id: jack, note: "Ready", release: true }, -9, "Builder");
  const late = await moveIssue(writes(d), seen, jack, stage("Done"), prefs, { from: "Doing" });
  expect(late.ok).toBe(false);
  expect(d.item(jack).stage).toBe("Review");
});

test("an issue an agent moved meanwhile stays where it is, and the move says where (B133)", async () => {
  const d = new IdeaDesk(now);
  const panel = d.issue("Draw the panel");
  const seen = d.p;
  const sends = writes(d);
  d.claim(panel, -5);
  const moved = await moveIssue(sends, seen, panel, stage("Review"), prefs, { from: "To do" });
  expect(moved).toMatchObject({
    ok: false,
    text: "Somebody has moved SY-1 to In progress since, so it stays there.",
  });
});

test("a move that changes more than the status offers no Undo (B133)", async () => {
  const d = new IdeaDesk(now);
  const filter = d.issue("Tune the filter");
  // Nobody has it any more once it is back in To do.
  d.act({ type: "claim", id: filter, worker: { kind: "Human", name: "Owner" } }, -10);
  const moved = await moveIssue(writes(d), d.p, filter, stage("To do"), prefs, { from: "Doing" });
  expect(moved.ok).toBe(true);
  expect(moved.undo).toBeUndefined();
});

test("what the owner put in Review goes back, unless somebody sent it since (B133)", async () => {
  for (const [from, name] of [
    ["Doing", "In progress"],
    ["Done", "Done"],
  ] as const) {
    const d = new IdeaDesk(now);
    const id = d.issue("Tune the filter", { stage: from });
    const back = () =>
      moveIssue(writes(d), d.p, id, stage(name), prefs, { from: "Review", back: true });
    const moved = await moveIssue(writes(d), d.p, id, stage("Review"), prefs, { from });
    expect(moved).toMatchObject({ ok: true, undo: from });
    expect(await back()).toMatchObject({ ok: true, text: `Undone. SY-1 is back in ${name}.` });
    expect(d.item(id).stage).toBe(from);
    await moveIssue(writes(d), d.p, id, stage("Review"), prefs, { from });
    d.deliver(id, -1);
    const late = await back();
    expect(late.text).toBe("SY-1 is waiting for a review, so it stays in Review.");
    expect(late.check).toBeUndefined();
  }
});

/** Something that is done, by what the owner loses when it goes back to work. */
const done: Record<string, { make: (d: IdeaDesk) => string; asks: string | undefined }> = {
  "what the owner closed": {
    make: (d) => {
      const id = d.issue("Tune the filter");
      d.change(id, { stage: "Done" }, -20);
      return id;
    },
    asks: undefined,
  },
  "what a coordinator closed": {
    make: (d) => {
      d.delegate();
      return d.closed("Tune the filter", -20).id;
    },
    asks: "Coordinator closed this, and you haven't looked at it yet. Reopen it?",
  },
  "what the owner looked at after that": {
    make: (d) => {
      d.delegate();
      const { id, spot } = d.closed("Tune the filter", -20);
      d.act({ type: "close", id, request: spot }, -10);
      return id;
    },
    asks: "You reviewed this after Coordinator closed it, and that won't count any more. Reopen it?",
  },
  "what the owner approved": {
    make: (d) => {
      const id = d.issue("Tune the filter");
      d.act({ type: "close", id, request: d.deliver(id, -20) }, -10);
      return id;
    },
    asks: "You approved this, and that won't count any more. Reopen it?",
  },
  "what a requirement counts on": {
    make: (d) => {
      const need = d.need("Stay in tune");
      const id = d.piece("Tune the filter", [need]);
      d.change(id, { stage: "Done" }, -20);
      d.check([need], -10);
      return id;
    },
    asks: "You reviewed “Stay in tune” with this done, and that won't count any more. Reopen it?",
  },
  "what an agent finished for itself": {
    make: (d) => {
      const above = d.issue("Tune the filter");
      d.claim(above, -30);
      const id = d.task(above, "Read the datasheet", -25);
      d.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, -22, "Builder");
      d.act({ type: "review", id, note: "Read" }, -20, "Builder");
      return id;
    },
    asks: "Builder finished this. Reopen it?",
  },
};
for (const [what, { make, asks }] of Object.entries(done))
  test(`${what} is ${asks ? "opened again only with a yes" : "put back by Undo"} (B133)`, async () => {
    const d = new IdeaDesk(now);
    const id = make(d);
    const { revision } = d.p;
    expect(d.item(id).stage).toBe("Done");
    expect(reopenAsks(d.p, id)).toBe(asks);
    const move = (sure?: string) =>
      moveIssue(writes(d), d.p, id, stage("In progress"), prefs, { from: "Done", sure });
    const first = await move();
    if (!asks) {
      expect(first).toMatchObject({ ok: true, undo: "Done" });
      return;
    }
    expect(first).toMatchObject({ ok: false, asks });
    expect(d.p.revision).toBe(revision);
    expect(await move(asks)).toEqual({ ok: true, project: d.p, text: expect.any(String) });
    expect(d.item(id).stage).toBe("Doing");
  });

test("the question names up to two requirements, and counts more (B133)", () => {
  const d = new IdeaDesk(now);
  const needs = ["Stay in tune", "Run for a day", "Fit in a bag"].map((title) => d.need(title));
  const id = d.piece("Tune the filter", needs);
  d.change(id, { stage: "Done" }, -20);
  d.check(needs.slice(0, 2), -15);
  expect(reopenAsks(d.p, id)).toMatch(/^You reviewed “Stay in tune” and “Run for a day” with/);
  d.check(needs.slice(2), -10);
  expect(reopenAsks(d.p, id)).toMatch(/^You reviewed 3 requirements with/);
});

test("a move says so when somebody dropped the issue meanwhile, or kept it for later (B133)", async () => {
  const d = new IdeaDesk(now);
  const [gone, same, bug] = [d.issue("Add a fan"), d.issue("Cool the case"), d.bug("It rattles")];
  d.decide(bug, { outcome: "accept" }, -15, "");
  d.act({ type: "dismiss", id: gone }, -5);
  const move = (id: string) =>
    moveIssue(writes(d), d.p, id, stage("In progress"), prefs, { from: "To do" });
  expect(await move(gone)).toMatchObject({
    ok: false,
    text: "It was just decided that SY-1 won't be done.",
  });
  d.decide(bug, { outcome: "back" }, -4, "");
  d.decide(bug, { outcome: "park" }, -3, "");
  expect((await move(bug)).text).toBe("SY-3 was kept for later a moment ago.");
  d.decide(bug, { outcome: "back" }, -2, "");
  expect((await move(bug)).text).toBe("Nobody has decided on SY-3 yet, so it can't be moved.");
  d.decide(bug, { outcome: "merge", into: same } as never, -1, "");
  expect((await move(bug)).text).toBe("SY-3 was merged into SY-2 a moment ago.");
  const put = await placeIssue(writes(d), d.p, gone, prefs.priorities, same);
  expect(put.text).toBe("It was just decided that SY-1 won't be done.");
});

/* The backlog */
const backlog = (d: IdeaDesk, more: Partial<BacklogInput> = {}) =>
  backlogOf({
    projects: d.projects(),
    choice: all,
    priorities: prefs.priorities,
    statuses: prefs.statuses,
    doing: new Map(),
    most: () => 100,
    now: now.getTime(),
    ...more,
  });
function queue(d: IdeaDesk) {
  const [one = "", two = "", three = ""] = ["One", "Two", "Three"].map((title) =>
    d.issue(title, { lane: "Next" }),
  );
  const epic = d.issue("Print the case", { kind: "Epic", lane: "Later" });
  return { one, two, three, epic, later: d.issue("Some day", { parent: epic }) };
}

test("a project with nothing to take shows on its own, or for what an agent changed (B115, B133)", () => {
  const d = new IdeaDesk(now);
  d.other.issue("Hear stations at night");
  const [first, id] = [d.issue("Write the manual"), d.issue("Trim the oscillator")];
  d.act({ type: "groom", id, note: "It drifts", place: "top" }, -20, "Coordinator");
  d.change(first, { stage: "Done" }, -15);
  const shown = () => backlog(d).groups.map(({ project }) => project.title);
  d.change(id, { stage: "Doing" }, -10);
  expect(shown()).toEqual(["Radio", "Synth"]);
  const nextWeek = backlog(d, { now: now.getTime() + 8 * 24 * 3_600_000 });
  expect(nextWeek.groups.map(({ project }) => project.title)).toEqual(["Radio"]);
  expect(backlog(d, { choice: only(d.p) }).groups).toMatchObject([{ ids: [], later: [] }]);
});

test("the backlog has what agents take next, in their order, by project (W17, W21, B133)", () => {
  const d = new IdeaDesk(now);
  const { three } = queue(d);
  d.act({ type: "order", ids: [three] }, -4);
  d.other.issue("Hear stations at night");
  d.other.p = { ...d.other.p, priority: "High" };
  const { groups, count, others } = backlog(d);
  expect(groups.map(({ project, rows }) => [project.title, titles(rows)])).toEqual([
    ["Radio", ["Hear stations at night"]],
    ["Synth", ["Three", "One", "Two"]],
  ]);
  expect(groups[1]?.later.map(({ item }) => item.title)).toEqual(["Some day"]);
  expect({ count, others }).toEqual({ count: 4, others: 0 });
  expect(backlog(d, { choice: only(d.p) })).toMatchObject({ count: 3, others: 1 });
  d.p = { ...d.p, status: "Paused" };
  expect(backlog(d, { most: () => 2 }).groups[1]).toMatchObject({
    rows: [{ item: { title: "Three" } }, { item: { title: "One" } }],
    ids: { length: 3 },
  });
  expect(backlog(d).groups[1]?.still).toBe(
    "Agents don't take anything from here while the project is paused.",
  );
});

test("the backlog says in a few words why something can't be taken yet (W17, B133)", () => {
  const d = new IdeaDesk(now);
  const first = d.issue("First");
  const says = (id: string) => barWords(row(d, id), { standard: undefined, now: now.getTime() });
  expect(says(first)).toBeUndefined();
  const second = d.issue("Second", { dependencies: [first] });
  expect(says(second)).toEqual({ text: "Blocked by SY-1" });
  d.act({ type: "hold", id: second, reason: "Not now" }, -5);
  expect(says(second)?.text).toBe("On hold, blocked by SY-1");
  const third = d.issue("Third", { assignee: { kind: "Agent", name: "Scout" } });
  expect(says(third)?.text).toBe("For Scout");
  // What waits for the owner is all that is said, whoever has it.
  const asks = d.issue("Asks");
  d.claim(asks, -4);
  expect(says(asks)?.text).toBe("Builder is working on this");
  d.ask(asks, "Mono or stereo?", -3, true);
  expect(says(asks)).toEqual({ text: "Waiting for your answer", wait: true });
  const mine = d.issue("Fourth", { assignee: { kind: "Human", name: "Owner" } });
  expect(says(mine)?.text).toBe("For you");
  d.handsOn();
  expect(says(first)?.text).toBe("Needs a plan that you've approved");
  d.plan(first, "Solder it?", "It holds better.");
  expect(says(first)).toEqual({ text: "Its plan is waiting for your answer", wait: true });
});

test("a move in the backlog writes the order Hub keeps, and nothing else moves (B133)", async () => {
  const d = new IdeaDesk(now);
  const { one, two, three } = queue(d);
  const order = () => backlogIds(d.p, prefs.priorities);
  expect(order()).toEqual([one, two, three]);
  const put = (id: string, before: string | undefined) =>
    placeIssue(writes(d), d.p, id, prefs.priorities, before);
  expect((await put(three, one)).text).toBe("SY-3 is number 1 in the backlog now.");
  expect(order()).toEqual([three, one, two]);
  expect(d.p.history.at(-1)?.work).toMatchObject({ type: "order", ids: [three] });
  expect((await put(three, undefined)).text).toBe("SY-3 is number 3 in the backlog now.");
  expect(order()).toEqual([one, two, three]);
  // While it is saved it stands there already, with one an agent has added since.
  expect(backlogIds(d.p, prefs.priorities, [two, one])).toEqual([two, one, three]);
  // One that is no longer there can't be placed by.
  const seen = d.p;
  const sends = writes(d);
  d.claim(one, -3);
  const gone = await placeIssue(sends, seen, three, prefs.priorities, one);
  expect(gone.ok).toBe(false);
  expect(order()).toEqual([two, three]);
});

test("Hub keeps the first 50 places, and says so for one further down (B133)", async () => {
  const d = new IdeaDesk(now);
  const ids = Array.from({ length: 53 }, (_, n) => d.issue(`Part ${n}`));
  const revision = d.p.revision;
  const far = await placeIssue(writes(d), d.p, ids[52] ?? "", prefs.priorities, ids[51]);
  expect(far).toMatchObject({ ok: false, text: farWords });
  expect(farWords).toMatch(/^Hub keeps the order you set for 50 issues in each project\./);
  expect(d.p.revision).toBe(revision);
});

test("what falls out of the first 50 places comes next after them (B133)", async () => {
  const d = new IdeaDesk(now);
  for (let n = 0; n < 80; n++) d.issue(`Part ${n}`, { priority: n < 10 ? "Low" : "High" });
  const order = () => backlogIds(d.p, prefs.priorities);
  const put = (at: number, before: number) => {
    const id = order()[at] ?? "";
    return placeIssue(writes(d), d.p, id, prefs.priorities, order()[before]).then(() => id);
  };
  const low = await put(75, 49);
  expect(order().indexOf(low)).toBe(49);
  await put(60, 0);
  expect(order().indexOf(low)).toBe(50);
  // Another one pushes the next one out, which then stands before it, as they stood before.
  const [last] = order().slice(49);
  await put(70, 0);
  expect(order().slice(50, 52)).toEqual([last, low]);
  // Once there is room again it is one of the 50.
  d.change(order()[0] ?? "", { stage: "Done" }, -1);
  d.change(order()[0] ?? "", { stage: "Done" }, -1);
  expect(order().slice(48, 50)).toEqual([last, low]);
  await put(5, 0);
  expect(order().slice(48, 50)).toEqual([last, low]);
});

test("what waits for an epic under Later is folded away with its epic, and comes back with it (B153)", () => {
  const d = new IdeaDesk(now);
  const { later, epic } = queue(d);
  const step = d.issue("Pick a colour", { kind: "Subtask", parent: later });
  // A lane that an issue has kept from before says nothing.
  const strap = d.issue("Sew a strap", { lane: "Later" });
  const folded = () => backlog(d).groups[0]?.later.map(({ item, epic }) => [item.id, epic?.title]);
  expect(folded()).toEqual([
    [later, "Print the case"],
    [step, "Print the case"],
  ]);
  expect(backlogIds(d.p, prefs.priorities)).toContain(strap);
  expect(backlog(d).fromLater).toBe(1);
  expect(orderChanged(2)).toMatch(/^The backlog goes by priority now, and the 2 issues you had/);
  expect(laterWords(1)).toBe("1 waits for an epic under Later");
  expect(laterWords(7)).toBe("7 wait for epics under Later");
  d.change(epic, { lane: "Next" });
  expect(folded()).toEqual([]);
  expect(backlogIds(d.p, prefs.priorities).slice(3)).toEqual([later, step, strap]);
});

test("what belongs to something that isn't planned isn't offered (B64, B133)", () => {
  const d = new IdeaDesk(now);
  const hum = d.bug("It hums");
  const coil = d.issue("Shield the coil", { parent: hum });
  expect(backlogIds(d.p, prefs.priorities)).not.toContain(coil);
  d.decide(hum, { outcome: "accept" }, -5, "");
  expect(backlogIds(d.p, prefs.priorities)).toContain(coil);
});

/* What shows while the owner is there */
const from = (d: IdeaDesk, more: Partial<IssuesFrom> = {}): IssuesFrom => ({
  ...ask(d),
  now: now.getTime(),
  doing: noDoing,
  placing: noPlacing,
  most: ten,
  tab: "list",
  sort: firstSort,
  prefs,
  asks: new Map(),
  ...more,
});
const noDoing = new Map<string, string>();
const noPlacing = new Map<string, string[]>();
const ten = () => 10;

test("an issue says what its session asks of the owner, and a new question waits its turn (B29, B133)", () => {
  const d = new IdeaDesk(now);
  const { panel } = some(d);
  const at = { id: "s1", name: "Sweep agent", itemId: panel, text: "Working", needsYou: false };
  const asks = (...sessions: SessionHold[]) => new Map(asksOf(new Map([[d.p.id, sessions]])));
  expect(asks(at, { ...at, needsYou: true, itemId: undefined })).toEqual(new Map());
  const asked = asks({ ...at, needsYou: true, text: "Needs you · permission" });
  expect(asked).toEqual(new Map([[row(d, panel).id, "Needs you · permission"]]));
  const [had, then] = [from(d), from(d, { asks: asked })];
  expect(issuesAtOnce(had, then)).toBe(false);
  // It is said in its row at once, and moves nothing.
  const places = (one: IssuesFrom) => placesOfIssues(issuesView(one), 100);
  for (const tab of ["list", "board"] as const)
    expect(places({ ...had, tab }), tab).toBe(places({ ...then, tab }));
});

test("only what would move something waits while the owner reads, and nothing they do themselves (B133, B141)", () => {
  const d = new IdeaDesk(now);
  const { panel } = some(d);
  const had = from(d);
  const places = (one: IssuesFrom, rows = 100) => placesOfIssues(issuesView(one), rows);
  // The choice is made anew whenever a project changes, and means the same.
  expect(issuesAtOnce(had, from(d, { choice: new Set() }))).toBe(false);
  d.claim(panel, 1);
  const then = from(d);
  expect(issuesAtOnce(had, then)).toBe(false);
  for (const tab of ["list", "board", "backlog"] as const)
    expect(places({ ...had, tab }), tab).not.toBe(places({ ...then, tab }));
  // Sorted by its number the row stays where it is, whatever it says now.
  const byKey = { sort: { by: "key", down: false } } as const;
  expect(places({ ...had, ...byKey })).toBe(places({ ...then, ...byKey }));
  // Nothing says so when it is further down than what shows.
  const byWho = { sort: { by: "who", down: true } } as const;
  expect(places({ ...had, ...byWho })).not.toBe(places({ ...then, ...byWho }));
  expect(places({ ...had, ...byWho }, 0)).toBe(places({ ...then, ...byWho }, 0));
  expect(issuesAtOnce(then, from(d, { filters: { ...noFilters, who: "nobody" } }))).toBe(true);
  expect(issuesAtOnce(then, from(d, { steps: true }))).toBe(true);
  expect(issuesAtOnce(then, from(d, { choice: only(d.p) }))).toBe(true);
  d.issue("Write the manual");
  expect(issuesAtOnce(then, from(d))).toBe(true);
});

test("the list keeps its order while the owner reads, and is sorted anew after that (W21, B133)", () => {
  const d = new IdeaDesk(now);
  const { panel } = some(d);
  const drawn = (one: IssuesFrom) => ({ from: one, view: issuesView(one) });
  const reading = { reads: true, anew: false };
  const next = (had: Drawn | undefined, now: ReturnType<typeof drawn>, how: typeof reading) =>
    drawnNext(had, now, now, how);
  const first = next(undefined, drawn(from(d)), reading);
  d.change(panel, { stage: "Done" }, 1);
  const after = drawn(from(d));
  const kept = next(first, after, reading);
  expect(titles(kept.rows)).toEqual(titles(first.rows));
  expect(kept.more).toBe(false);
  expect(next(kept, after, reading)).toBe(kept);
  // An agent's own new one waits, and the page can say so.
  d.bug("The lamp flickers", "", { minutes: 2 });
  const more = next(kept, drawn(from(d)), reading);
  expect(titles(more.rows)).toEqual(titles(first.rows));
  expect(more.more).toBe(true);
  // Asked for, left alone or asked for something else, all of it is as it is now.
  for (const [to, how] of [
    [from(d), { reads: true, anew: true }],
    [from(d), { reads: false, anew: false }],
    [from(d, { sort: sortOn(firstSort, "title") }), reading],
  ] as const) {
    const fresh = next(more, drawn(to), how);
    expect(titles(fresh.rows)).toContain("The lamp flickers");
    expect(titles(fresh.rows)).not.toContain("Draw the panel");
    expect(fresh.more).toBe(false);
    expect(fresh.turn).toBe(more.turn + 1);
  }
});

test("where everything stood, each row, card and count is as it is now (B141, W21)", () => {
  const d = new IdeaDesk(now);
  const { panel, jack } = some(d);
  const night = d.other.issue("Hear stations at night");
  const saved = (tab: IssuesFrom["tab"], more: Parameters<typeof from>[1] = {}) => {
    const one = { ...from(d, more), tab };
    return { from: one, view: issuesView(one) };
  };
  const had = { list: saved("list"), board: saved("board"), backlog: saved("backlog") };
  const mine = "Agent:Builder";
  const nobody = saved("list", { filters: { ...noFilters, who: "nobody" } });
  const asked = saved("list", { filters: { ...noFilters, words: "SY-99" } });
  d.change(panel, { title: "Draw the front panel" }, 1);
  d.act({ type: "claim", id: panel, worker: { kind: "Agent", name: "Builder" } }, 2, "Builder");
  const gone = { projects: d.projects().filter((p) => p.id === d.p.id) };
  const texts = (rows: readonly Listed[]) =>
    Object.fromEntries(rows.map((one) => [one.item.title, one.gone ? "gone" : (one.moved ?? "")]));

  const list = liveView(had.list.view, saved("list", gone));
  if (list.tab !== "list" || had.list.view.tab !== "list") throw Error("No list");
  const before = had.list.view.list;
  expect(list.list.rows.map((one) => one.id)).toEqual(before.rows.map((one) => one.id));
  expect(list.list.rows.find((one) => one.item.id === panel)?.stage).toBe("Doing");
  expect(texts(list.list.rows)["Hear stations at night"]).toBe("gone");
  expect(list.list.count).toBe(before.count - 1);

  const board = liveView(had.board.view, saved("board", gone));
  if (board.tab !== "board") throw Error("No board");
  const toDo = board.board.columns[0];
  expect(texts(toDo?.cards ?? [])).toMatchObject({
    ...{ "Draw the front panel": "Moved to In progress", "Hear stations at night": "gone" },
    "Wire the jack": "",
  });
  // The head counts what belongs there now, whatever still stands there.
  expect(toDo?.count).toBe((toDo?.cards.length ?? 0) - 2);

  const backlog = liveView(had.backlog.view, saved("backlog"));
  if (backlog.tab !== "backlog") throw Error("No backlog");
  const group = backlog.backlog.groups.find(({ project }) => project.id === d.p.id);
  expect(texts(group?.rows ?? [])["Draw the front panel"]).toBe("Moved to In progress");
  expect(group?.ids).toContain(panel);
  expect(group?.now).not.toContain(panel);
  expect(group?.now).toContain(jack);
  expect(group?.count).toBe((group?.ids.length ?? 0) - 1);
  expect(night).toBeTruthy();

  // One that fits no more stays where it was, with who has it now.
  const still = liveView(nobody.view, saved("list", { filters: { ...noFilters, who: "nobody" } }));
  if (still.tab !== "list") throw Error("No list");
  const it = still.list.rows.find((one) => one.item.id === panel);
  expect(it?.who && `${it.who.kind}:${it.who.name}`).toBe(mine);
  // A line above the rows stays as well, and says what is so now.
  const there = saved("list", { filters: { ...noFilters, words: "SY-2" } });
  const line = liveView(asked.view, there);
  expect(line.tab === "list" && line.list.asked?.text).toBe("SY-2 fits your filters now.");
});

test("one epic narrows the list, the board and the backlog, and rows say which they are in (B152)", () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const voice = d.issue("Second voice", { kind: "Epic", parent: sound, lane: "Next" });
  const box = d.issue("Box", { kind: "Epic", lane: "Later" });
  const over = d.issue("Etch", { kind: "Epic", stage: "Done" });
  const [filter = "", screws = "", bass = "", lid = ""] = [
    d.issue("Tune the filter", { parent: sound }),
    d.issue("Buy screws"),
    d.issue("Add a bass", { parent: voice }),
    d.issue("Print the lid", { parent: box }),
    d.issue("Smooth the knob", { parent: sound }),
  ];
  const step = d.issue("Read the pots", { parent: filter, kind: "Subtask" });
  const at = (id: string) => pictureId(d.p, id);
  const of = (epic: string, more: Partial<Filters> = {}) =>
    titles(list(d, { filters: { epic, ...more } }).rows).sort();
  // What is in an epic inside it is in it too, and so is what belongs to one of its issues.
  expect(of(at(sound))).toEqual([
    ...["Add a bass", "Read the pots", "Smooth the knob", "Tune the filter"],
  ]);
  expect(of(at(voice))).toEqual(["Add a bass"]);
  expect(of("none")).toEqual(["Buy screws"]);
  expect(of(at(sound), { type: "Epic" })).toEqual(["Second voice"]);
  expect(of(`another-project:${sound}`)).toEqual([]);
  const rows = issueRows(d.p);
  expect([step, bass, voice, screws, sound].map((id) => rows.get(id)?.epic?.title)).toEqual([
    ...["Sound", "Second voice", "Sound", undefined, undefined],
  ]);
  // Those that aren't closed can be chosen, by when they come, and the chosen one is always there.
  const choices = (chosen: string) =>
    epicChoices([d.p, d.other.p], all, chosen, prefs.lanes).flatMap(({ epics }) =>
      epics.map(({ title }) => title),
    );
  expect(choices("any")).toEqual(["Sound", "Second voice", "Box"]);
  expect(choices(at(over))).toEqual(["Sound", "Second voice", "Box", "Etch"]);
  expect(epicChoices([d.p], only(d.other.p), "any", prefs.lanes)).toEqual([]);
  // One that is named by its number says which epic it is in.
  const named = rows.get(lid)?.key ?? "";
  const told = letThrough(ask(d, { filters: { epic: at(sound), words: named } }));
  expect(told.asked?.text).toBe(`${named} is in “Box”, so the filters leave it out.`);
  const words = letThrough(ask(d, { filters: { epic: at(sound), words: "print" } }));
  expect(words.hidden?.show?.filters.epic).toBe("any");
  expect(isFiltered({ ...noFilters, epic: "none" }, true)).toBe(true);
  // On the board it is the same, and in the backlog each keeps its number among all of them.
  const cards = board(d, { filters: { epic: at(sound) } }).columns.flatMap((c) => titles(c.cards));
  expect(cards.sort()).toEqual(of(at(sound)));
  const inOrder = (epic: string) => backlog(d, { filters: { epic } }).groups;
  const [group, ...more] = inOrder(at(sound));
  expect(more).toEqual([]);
  const order = backlogIds(d.p, prefs.priorities);
  expect(group?.ids).toEqual(order.filter((id) => ![screws, lid].includes(id)));
  expect(group?.ids.map((id) => group.at?.get(id))).toEqual(
    group?.ids.map((id) => order.indexOf(id) + 1),
  );
  expect(inOrder("any")[0]?.at).toBeUndefined();
  expect(inOrder(at(over))).toEqual([]);
  // Put after one that shows, it comes right after that, whatever is hidden in between.
  expect(afterThat(["a", "b", "c", "d"], "a", "c")).toBe("d");
  expect(afterThat(["a", "b", "c", "d"], "d", "a")).toBe("b");
  expect(afterThat(["a", "b", "c", "d"], "a", "d")).toBeUndefined();
});

test("settings that say the same aren't something new (B133)", () => {
  const d = new IdeaDesk(now);
  some(d);
  const had = from(d);
  const read = structuredClone({ ...prefs });
  expect(issuesAtOnce(had, from(d, { prefs: read }))).toBe(false);
  read.stages = read.stages.map((one) =>
    one.id === "Doing" ? { ...one, name: "Under way" } : one,
  );
  expect(issuesAtOnce(had, from(d, { prefs: read }))).toBe(true);
});

test("a saved view keeps the filters, the order and which view it is (W21, B133)", () => {
  const mine: SavedIssues = {
    name: "Bugs of Scout",
    tab: "board",
    filters: { type: "bug", status: "open", who: "Agent:Scout", epic: "none", words: "" },
    sort: { by: "title", down: false },
    steps: true,
  };
  const saved = withSaved(withSaved([], mine), { ...mine, name: "All bugs" });
  expect(readSaved(JSON.stringify(saved))).toEqual(saved);
  expect(withSaved(saved, { ...mine, steps: false })).toHaveLength(2);
  expect(openSaved(mine, prefs, [])).toEqual({ view: mine });
  // One for a type that is gone says so and shows more, never something else.
  const old = { ...mine, filters: { ...mine.filters, type: "gone" } };
  expect(openSaved(old, prefs, [])).toEqual({
    view: { ...mine, filters: { ...mine.filters, type: "work" } },
    gone: "The type this view was for is gone, so it shows more than before.",
  });
  // The same goes for one of an epic that isn't there any more, and one that is closed still is.
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic", stage: "Done" });
  const inSound = { ...mine, filters: { ...mine.filters, epic: pictureId(d.p, sound) } };
  expect(openSaved(inSound, prefs, [d.p])).toEqual({ view: inSound });
  const lost = { ...inSound, filters: { ...inSound.filters, status: "gone" } };
  expect(openSaved(lost, prefs, [])).toEqual({
    view: { ...mine, filters: { ...mine.filters, epic: "any" } },
    gone: "The status and the epic this view was for are gone, so it shows more than before.",
  });
  // Whatever stands there, it never stops the page.
  for (const bad of [null, "", "{", "7", '[1,null,{"name":""},{"name":"x","tab":"y"}]'])
    expect(readSaved(bad)).toEqual([]);
  expect(readSaved('[{"name":"x","tab":"list","sort":{"by":"color"}}]')).toEqual([
    { name: "x", tab: "list", filters: noFilters, sort: firstSort, steps: false },
  ]);
});
