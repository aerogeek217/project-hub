import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { type Made, toIdea, toIdeaWrong } from "../packages/core/becomes";
import type { Choice } from "../packages/core/choice";
import {
  type IdeasIn,
  type IdeasInput,
  ideaFrom,
  ideasId,
  ideasIn,
  ideasNow,
  placesOfIdeas,
  theirsLine,
} from "../packages/core/ideasColumn";
import { type Board, issueBoard, opensOn } from "../packages/core/issuesBoard";
import { type Filters, newestOf, noFilters } from "../packages/core/issuesPage";
import { type IssuesFrom, issuesAtOnce, issuesView, leftOf } from "../packages/core/issuesView";
import { needsYou } from "../packages/core/now";
import type { IdeaCard } from "../packages/core/picture";
import { Sends } from "../packages/core/sends";
import { triageRows } from "../packages/core/triagePage";
import { takeBack } from "../packages/core/undoDesk";
import { IdeaDesk } from "./fixtures/idea-desk";
import { goesBy } from "./fixtures/levels";

/* The column of ideas on the board: which there are, what each says, and going back to one (B153). */

const now = new Date("2026-12-22T12:00:00.000Z");
const prefs = defaults();
const { lanes } = prefs;
const everything: Choice = new Set();
const noMaking: IdeasInput["making"] = new Map();
const noMoves = new Map<string, string>();
const noOrders = new Map<string, string[]>();
const ten = () => 10;
const titles = (rows: readonly { title: string }[]) => rows.map(({ title }) => title);
const mine = (d: IdeaDesk, title: string, minutes = -100) =>
  d.act(
    {
      type: "create",
      fields: { kind: "Issue", title },
      suggest: "park",
      origin: "idea",
    } as WorkInput,
    minutes,
  );
/** What the page has, with a coordinator there to sort what agents had. */
function has(d: IdeaDesk): IdeasInput {
  const projects = d.projects();
  const there = [{ name: "Coordinator", sessions: [] }];
  const triage = triageRows(projects, { standard: goesBy(), there });
  const needs = needsYou({ projects, triage, now: now.getTime() });
  return { entries: d.entries, needs, triage, making: noMaking, lanes };
}
const look = (d: IdeaDesk, more: { choice?: Choice; words?: string } = {}, input = has(d)) =>
  ideasIn(
    { projects: d.projects(), choice: everything, words: "", now: now.getTime(), ...more },
    input,
  );
async function some(d: IdeaDesk) {
  const strap = mine(d, "Clip it to a strap", -200);
  const voice = d.idea("A second voice", "A deeper note", { minutes: -150 });
  d.decide(voice, { outcome: "accept", leave: true, note: "Worth it" }, -140);
  const glow = mine(d, "Keys that glow", -100);
  d.idea("Print the score", "", { minutes: -90 });
  const free = await d.loose("A box for the stage");
  return { strap, voice, glow, free };
}

test("it has the owner's ideas and those passed on to them, what waits first and then the newest (B153)", async () => {
  const d = new IdeaDesk(now);
  const { voice } = await some(d);
  d.issue("Tune the filter");
  const { ideas, theirs, left } = look(d);
  expect(titles(ideas)).toEqual([
    "A second voice",
    "Keys that glow",
    "Clip it to a strap",
    "A box for the stage",
  ]);
  expect(ideas.map(({ waits }) => !!waits)).toEqual([true, false, false, false]);
  expect(titles(theirs)).toEqual(["Print the score"]);
  expect(left).toEqual({ others: 0, none: 0 });
  // One the owner has just answered is gone before that is saved.
  const input = has(d);
  const id = ideas.find(({ of }) => of === voice)?.id ?? "";
  const making = new Map([[id, { to: "away" as const }]]);
  expect(titles(look(d, {}, { ...input, making }).ideas)).not.toContain("A second voice");
});

test("the choice of projects and the words narrow it down, and the page counts what is left out (B153, W21)", async () => {
  const d = new IdeaDesk(now);
  await some(d);
  const there = look(d, { choice: new Set([d.p.id]) });
  expect(titles(there.ideas)).not.toContain("A box for the stage");
  expect(there.left).toEqual({ others: 0, none: 1 });
  expect(look(d, { choice: new Set([d.other.p.id]) }).left).toEqual({ others: 3, none: 1 });
  const found = (words: string) => {
    const { ideas, theirs } = look(d, { words });
    return titles([...ideas, ...theirs]);
  };
  expect(found("STAGE box")).toEqual(["A box for the stage"]);
  // What an idea says finds it as well, and a key only that one.
  expect(found("deeper")).toEqual(["A second voice"]);
  expect(found("sy-4")).toEqual(["Print the score"]);
  expect(found("sy-40")).toEqual([]);
});

const from = (d: IdeaDesk, more: Partial<Filters> = {}, choice = everything): IssuesFrom => ({
  ...{ tab: "board", projects: d.projects(), choice, filters: { ...noFilters, ...more } },
  ...{ steps: false, today: "2026-12-22", now: now.getTime(), sort: { by: "changed", down: true } },
  ...{ doing: noMoves, placing: noOrders, most: ten, asks: new Map(), prefs },
  ideas: has(d),
});
const boardOf = (at: IssuesFrom) => {
  const view = issuesView(at);
  if (view.tab !== "board" || !view.ideas) throw Error("No board");
  return { board: view.board, ideas: view.ideas, left: leftOf(view) };
};
test("the board neither hides an idea nor asks for it, since the column has it (B153, B133)", async () => {
  const d = new IdeaDesk(now);
  await some(d);
  d.issue("Tune the voice");
  const said = boardOf(from(d, { words: "voice" }));
  expect(said.board.hidden).toBeUndefined();
  expect(titles(said.ideas.ideas)).toEqual(["A second voice"]);
  const key = boardOf(from(d, { words: "SY-2" }));
  expect(key.board.asked).toBeUndefined();
  expect(titles(key.ideas.ideas)).toEqual(["A second voice"]);
  // One in a project that isn't chosen is told as before.
  const other = boardOf(from(d, { words: "SY-2" }, new Set([d.other.p.id])));
  expect(other.board.asked?.text).toContain("which you haven't picked at the top");
  expect(boardOf(from(d, {}, new Set([d.other.p.id]))).left).toEqual({ others: 4, none: 1 });
  // An idea the owner wrote down shows at once, also one that belongs to no project.
  const had = from(d);
  expect(issuesAtOnce(had, from(d))).toBe(false);
  await d.loose("From an agent", "It hums", "Builder");
  expect(issuesAtOnce(had, from(d))).toBe(false);
  await d.loose("From the owner");
  expect(issuesAtOnce(had, from(d))).toBe(true);
});

test("a board with room for one column opens on the ideas only when no work waits (B153, B133)", async () => {
  const d = new IdeaDesk(now);
  const open = (board: Board, ideas: IdeasIn) =>
    opensOn(
      board,
      new Map(),
      { standard: { review: undefined, now: now.getTime() }, there: undefined },
      ideas,
    );
  const at = () => {
    const { board, ideas } = boardOf(from(d));
    return open(board, ideas);
  };
  expect(at()).toBeUndefined();
  mine(d, "Keys that glow");
  expect(at()).toBe(ideasId);
  d.issue("Tune the filter");
  expect(at()).toBe("To do");
  const voice = d.idea("A second voice", "", { minutes: -50 });
  d.decide(voice, { outcome: "accept", leave: true, note: "Worth it" }, -40);
  expect(at()).toBe(ideasId);
  const print = d.issue("Print the case");
  d.change(print, { stage: "Review" }, -5, "Builder");
  expect(at()).toBe("Review");
  expect(issueBoard({ ...from(d), ...prefs }).columns[0]?.id).toBe("To do");
});

test("a card says whose idea it is and since when, and the line what agents had (B153)", async () => {
  const d = new IdeaDesk(now);
  const { voice } = await some(d);
  const bug = d.bug("The knob squeaks", "", { minutes: -80 });
  d.decide(bug, { outcome: "park" }, -70, "");
  await d.loose("A lighter case", "Of wood", "Scout");
  const { ideas, theirs } = look(d);
  const words = (title: string) => {
    const card = [...ideas, ...theirs].find((one) => one.title === title) as IdeaCard;
    return ideaFrom(card);
  };
  expect(words("Keys that glow").words).toBe("Your idea");
  expect(words("A second voice")).toMatchObject({ words: "Builder's idea", who: "Builder" });
  expect(words("The knob squeaks").words).toBe("Reported by Builder");
  expect(words("A lighter case").words).toBe("Scout's idea");
  // It is from when it was had, and not from when somebody passed it on.
  expect(words("A second voice").since).toBe(
    d.p.history.find((e) => e.work && "item" in e.work && e.work.item.id === voice)?.at,
  );
  const rows = (...all: ("sorting" | "nobody" | "kept")[]) =>
    all.map((theirs) => ({ theirs }) as IdeaCard);
  expect(theirsLine(rows("sorting", "nobody"), true)).toBe("2 more from agents aren't sorted yet");
  expect(theirsLine(rows("sorting"), false)).toBe("1 from agents isn't sorted yet");
  expect(theirsLine(rows("kept"), true)).toBe("1 more from agents was kept for later");
  expect(theirsLine(rows("kept", "sorting"), true)).toBe(
    "2 more from agents aren't sorted yet or were kept for later",
  );
});

test("while the owner reads each keeps its place and says what became of it (B153, B141)", async () => {
  const d = new IdeaDesk(now);
  const { strap, glow, voice } = await some(d);
  const had = look(d);
  d.decide(strap, { outcome: "accept" }, -30, "");
  d.decide(glow, { outcome: "accept", kind: "Epic", lane: "Now" }, -29, "");
  d.decide(voice, { outcome: "drop" }, -28, "");
  d.entries = [];
  const by = { lanes, ended: () => true };
  const then = look(d);
  const live = ideasNow(had, then, newestOf(d.projects()), by);
  expect(live.ideas.map(({ title, moved, waits }) => [title, moved, waits])).toEqual([
    ["A second voice", "Won't do", undefined],
    ["Keys that glow", "An epic under Now now", undefined],
    ["Clip it to a strap", "An issue now", undefined],
    ["A box for the stage", "Not waiting here any more", undefined],
  ]);
  expect(JSON.stringify(placesOfIdeas(live, false))).toBe(
    JSON.stringify(placesOfIdeas(had, false)),
  );
  expect(JSON.stringify(placesOfIdeas(then, false))).not.toBe(
    JSON.stringify(placesOfIdeas(had, false)),
  );
});

/** The page's writes, by the rules every write follows. */
const writer = (d: IdeaDesk) =>
  new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: () => {},
    words: ({ reason, why }) => why ?? `refused: ${reason}`,
  });
/** Undo, on the newest state of the project. */
function back(d: IdeaDesk, made: Made) {
  if (!made.ok || made.event === undefined) throw Error(`Nothing to take back: ${made.text}`);
  return takeBack(writer(d), d.p, made.event, { status: ({ stage }) => stage });
}
test("an issue nobody has started goes back to the ideas, and Undo plans it where it was (B153)", async () => {
  const d = new IdeaDesk(now);
  const epic = d.issue("Sound", { kind: "Epic", lane: "Now" });
  const id = d.issue("Tune the filter", { parent: epic, priority: "High" });
  const had = d.item(id);
  const made = await toIdea(writer(d), d.p, id);
  expect(made).toMatchObject({ ok: true, text: "You made SY-2 an idea." });
  expect(titles(look(d).ideas)).toEqual(["Tune the filter"]);
  expect(await back(d, made)).toMatchObject({
    ok: true,
    text: "Undone. SY-2 is back in To do.",
  });
  expect(d.item(id)).toEqual({ ...had, revision: d.item(id).revision });
  // Whatever was decided since stays.
  const again = await toIdea(writer(d), d.p, id);
  d.decide(id, { outcome: "drop" }, 1, "");
  expect((await back(d, again)).ok).toBe(false);
  expect(d.item(id).suggestion).toBe("dismissed");
});

test("what was an idea is the one it was, and what somebody has begun stays work (B153, B132)", async () => {
  const d = new IdeaDesk(now);
  const epic = d.issue("Sound", { kind: "Epic" });
  const id = mine(d, "Keys that glow");
  d.decide(id, { outcome: "accept", kind: "Issue", under: epic }, -50, "");
  const seen = d.p;
  const made = await toIdea(writer(d), d.p, id);
  expect(d.item(id)).toMatchObject({ suggestion: "parked", parent: null });
  expect((await back(d, made)).text).toBe("Undone. SY-2 is back in To do.");
  expect(d.item(id).parent).toBe(epic);
  // It goes only for the version the owner had before them.
  d.change(id, { description: "In the dark" }, 2);
  expect((await toIdea(writer(d), d.p, id, seen)).ok).toBe(false);
  expect(toIdeaWrong(d.p, id, now)).toBeUndefined();
  d.claim(id, -5);
  expect(toIdeaWrong(d.p, id, now)).toBeTruthy();
  expect(toIdeaWrong(d.p, epic, now)).toBeTruthy();
  const sent = await toIdea(writer(d), d.p, id);
  expect(sent.ok).toBe(false);
  expect(d.item(id).suggestion).toBe("accepted");
});
