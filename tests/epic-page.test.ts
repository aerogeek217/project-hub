import { expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import { placeIssue } from "../packages/core/backlog";
import {
  addIssue,
  countOf,
  type EpicInput,
  type EpicView,
  epicNow,
  epicView,
  findFor,
  hasPage,
  placesOfEpic,
} from "../packages/core/epicPage";
import { needsYou } from "../packages/core/now";
import { goingOf, waiting } from "../packages/core/picture";
import { undoReport } from "../packages/core/report";
import { triageRows } from "../packages/core/triagePage";
import { IdeaDesk } from "./fixtures/idea-desk";
import { goesBy } from "./fixtures/levels";
import { ownerWrites } from "./fixtures/owner-writes";

/* The page of one epic: its issues by what needs the owner, and adding to them (W21, B152). */

const now = new Date("2026-12-22T12:00:00.000Z");
const { priorities } = defaults();
function look(d: IdeaDesk, epic: string, more: Partial<EpicInput> = {}) {
  const triage = triageRows([d.p], { standard: goesBy(), there: [] });
  const needs = needsYou({ projects: [d.p], triage, now: now.getTime() });
  const view = epicView({
    ...{ project: d.p, epic, needs, triage, priorities, steps: false, now: now.getTime() },
    ...{ standard: undefined, ...more },
  });
  return {
    view,
    going: goingOf(d.p, epic, waiting({ projects: [d.p], needs, triage }), new Map()),
  };
}
const epic = (d: IdeaDesk, title: string, more: object = {}) =>
  d.issue(title, { kind: "Epic", ...more });
/** The titles in each part, with what the row says of each. */
const drawn = ({ parts }: EpicView) =>
  Object.fromEntries(
    parts.map(({ id, rows }) => [
      id,
      rows.map(({ item, says, moved }) => [item.title, moved ?? says].filter(Boolean).join(" · ")),
    ]),
  );

test("an epic's issues stand by what needs the owner, and none is missing (B152)", async () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const inTune = { parent: tune };
  const knob = d.issue("Smooth the knob", { ...inTune, priority: "Low" });
  const trim = d.issue("Trim it", { ...inTune, priority: "High" });
  const held = d.issue("Tune the filter", inTune);
  const sent = d.issue("Fit the jack", inTune);
  const asked = d.issue("Pick a chip", inTune);
  // What an issue itself has from before, when it still had a lane, says nothing (B153).
  d.issue("Paint the case", { ...inTune, lane: "Later" });
  const dent = d.issue("Dent the lid", inTune);
  d.decide(dent, { outcome: "park" }, -5, "");
  d.issue("Draw the panel", { ...inTune, stage: "Done" });
  d.bug("The knob squeaks", "", { agent: "", fields: inTune });
  d.claim(held, -10);
  d.deliver(sent, -30);
  d.ask(asked, "Which chip?", -50);
  const { view, going } = look(d, tune);
  expect(drawn(view)).toEqual({
    needs: ["Pick a chip", "Fit the jack", "The knob squeaks"],
    doing: ["Tune the filter"],
    // By their priority, as in the backlog.
    next: ["Trim it", "Paint the case", "Smooth the knob"],
    later: ["Dent the lid · Kept for later"],
    done: ["Draw the panel"],
  });
  const row = (id: string) => view.parts.flatMap(({ rows }) => rows).find((r) => r.item.id === id);
  expect(row(asked)?.waits?.kind).toBe("decide");
  expect(row(sent)?.waits?.kind).toMatch(/verify|review/);
  expect(row(knob)?.placed).toBe(true);
  // The card counts the same: all of them but what nobody has sorted.
  const all = view.parts.flatMap(({ rows }) => rows);
  expect(all.filter(({ unplanned }) => !unplanned)).toHaveLength(going.total);
  expect(going).toMatchObject({ done: 1, total: 7, unplanned: 2, waits: 3 });
  expect([countOf(view, "needs"), countOf(view, "done")]).toEqual([3, 1]);
  // The order the owner gives the backlog is the order here.
  await placeIssue(ownerWrites(d), d.p, knob, priorities, trim);
  expect(drawn(look(d, tune).view).next).toEqual([
    ...["Smooth the knob", "Trim it", "Paint the case"],
  ]);
});

test("what an epic asks for itself, what is stuck in it and what is in it besides (B152)", () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const inTune = { parent: tune };
  const jack = d.issue("Wire the jack", inTune);
  const knob = d.issue("Smooth the knob", inTune);
  d.act({ type: "hold", id: knob, reason: "Waiting for parts" }, -200);
  const trim = d.issue("Trim it", { ...inTune, dependencies: [jack] });
  epic(d, "Follow a clock", { ...inTune, lane: "Next" });
  const step = d.task(jack, "Solder one side", -60);
  const { view } = look(d, tune);
  const says = view.parts.flatMap(({ rows }) => rows).map(({ item, says }) => [item.id, says]);
  expect(Object.fromEntries(says)).toEqual({
    ...{ [jack]: undefined, [knob]: "On hold: Waiting for parts", [trim]: "Waiting for SY-2" },
  });
  // Another epic in it has its own issues, and stands below the parts.
  expect(view.inside.map(({ title }) => title)).toEqual(["Follow a clock"]);
  // What agents broke an issue into shows with the switch for it, and never as an issue of the epic.
  const all = view.parts.flatMap(({ rows }) => rows);
  expect(all.map(({ item }) => item.id)).not.toContain(step);
  expect(all.flatMap(({ steps }) => steps)).toEqual([]);
  const shown = look(d, tune, { steps: true }).view.parts.flatMap(({ rows }) => rows);
  expect(shown.find(({ item }) => item.id === jack)?.steps.map(({ item }) => item.id)).toEqual([
    step,
  ]);
});

test("a row stays in the part it stood in while the owner reads, and says where it is now (B152)", () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const box = epic(d, "Print the case", { lane: "Next" });
  const inTune = { parent: tune };
  const knob = d.issue("Smooth the knob", inTune);
  const jack = d.issue("Wire the jack", inTune);
  d.issue("Trim it", inTune);
  const had = look(d, tune).view;
  d.claim(knob, -5);
  d.change(jack, { parent: box });
  d.issue("Tune the filter", inTune);
  const next = look(d, tune).view;
  expect(placesOfEpic(had, false)).not.toBe(placesOfEpic(next, false));
  const still = epicNow(had, next, d.p);
  expect(drawn(still)).toMatchObject({
    doing: [],
    next: [
      "Smooth the knob · In progress now",
      "Wire the jack · Not in this epic any more",
      "Trim it",
    ],
  });
  // How many there are is as of now all the same.
  expect(countOf(next, "next")).toBe(2);
  expect(epicNow(next, next, d.p)).toBe(next);
});

test("a title adds an issue to the epic, and can be taken back (B152)", async () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const made = await addIssue(ownerWrites(d), d.p, tune, "Fit the feet");
  expect(made).toMatchObject({ ok: true, text: "Added SY-2 to the backlog." });
  expect(d.item(made.id as string)).toMatchObject({
    ...{ title: "Fit the feet", parent: tune, stage: "To do" },
  });
  expect(d.p.history.at(-1)).toMatchObject({ actor: "Owner" });
  expect(drawn(look(d, tune).view).next).toEqual(["Fit the feet"]);
  expect((await undoReport(ownerWrites(d), made.id as string)).text).toBe(
    "Undone. You can still find SY-2 in Issues by its number.",
  );
  expect(drawn(look(d, tune).view).next).toEqual([]);
  // An epic that is closed takes nothing in.
  const [stale, sends] = [d.p, ownerWrites(d)];
  d.change(tune, { stage: "Done" }, -1);
  const text = "The epic was closed meanwhile, so “Fit the feet” wasn't added.";
  for (const way of [sends, ownerWrites(d)])
    expect(await addIssue(way, stale, tune, "Fit the feet")).toMatchObject({ ok: false, text });
});

test("what is typed finds an issue that is there by its number or its title (B152)", () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const box = epic(d, "Print the case", { lane: "Next" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  const lid = d.issue("Smooth the lid", { parent: box });
  const sand = d.issue("Sand it smooth", {});
  const done = d.issue("Smooth the edge", { stage: "Done" });
  d.claim(sand, -5);
  const found = (typed: string) => {
    const { exact, found } = findFor(d.p, tune, typed, now.getTime());
    const said = ({ row, not }: (typeof found)[number]) => [row.item.id, not];
    return exact ? { exact: said(exact) } : found.map(said);
  };
  for (const typed of ["SY-4", "sy-4", "#4", "4", " 4 "])
    expect(found(typed)).toEqual({ exact: [lid, undefined] });
  expect(found("SY-3")).toEqual({ exact: [knob, "is in this epic already"] });
  expect(found("SY-6")).toEqual({ exact: [done, "is done"] });
  expect(found("XY-4")).toEqual([]);
  // Those that can come here first, and none that is done.
  expect(found("smooth")).toEqual([
    [lid, undefined],
    [sand, "is with Builder"],
    [knob, "is in this epic already"],
  ]);
  expect(found("s")).toEqual([]);
  // Neither the epic itself nor another is an issue.
  expect(found("play")).toEqual([]);
  expect(hasPage(d.item(tune))).toBe(true);
  expect(hasPage(d.item(lid))).toBe(false);
});
