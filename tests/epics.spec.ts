import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, openPicture, sideways } from "./fixtures/idea-page";
import { choose, goTo, issue, issueRow, issuesView, view } from "./fixtures/nav";

/* Epics in the owner's window (W21, B152): one set of columns, how one is closed and opened again,
   and the page an epic has. A stubbed desktop answers by the store's rules. Everything is made up. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Locator | Page, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const column = (page: Page, id: string) => view(page).locator(`[data-column="${id}"]`);
const cards = (page: Page, id: string) => column(page, id).locator(".epic-card h3");
const card = (page: Page, title: string) =>
  view(page).locator(".epic-card", { has: page.getByRole("button", { name: title, exact: true }) });
const closing = (page: Page, title: string) =>
  page.getByRole("dialog", { name: `Close “${title}”` });
const epic = (d: IdeaDesk, title: string, lane: string, more: object = {}) =>
  d.issue(title, { kind: "Epic", lane, ...more });
/** Hub's own column, which no lane can have as its ID. */
const done = ":done";

/** A synth with an epic in each column, and work of every kind in the first. */
function synth(d: IdeaDesk) {
  const play = epic(d, "Play a tune", "Now");
  const clock = epic(d, "Follow a clock", "Next");
  const box = epic(d, "Print the case", "Later");
  const board = epic(d, "Etch the board", "Now", { stage: "Done" });
  const inPlay = { parent: play };
  const filter = d.issue("Tune the filter", inPlay);
  const knob = d.issue("Smooth the knob", { ...inPlay, priority: "High" });
  const trim = d.issue("Trim the oscillator", inPlay);
  const panel = d.issue("Draw the panel", { ...inPlay, stage: "Done" });
  const jack = d.issue("Wire the jack", { parent: clock });
  d.issue("Cut the copper", { parent: board, stage: "Done" });
  return { play, clock, box, board, filter, knob, trim, panel, jack };
}
/** Closed so many days ago. */
const closed = (d: IdeaDesk, title: string, days: number) => {
  const id = epic(d, title, "Now");
  d.change(id, { stage: "Done" }, -days * 24 * 60);
  return id;
};

for (const width of [1280, 390])
  test(`epics stand in Now, Next, Later and Done, in a window ${width} wide (W21, B152)`, async ({
    page,
  }) => {
    const d = await desk();
    const { play, jack } = synth(d);
    // What the store says of its status is no column.
    d.change(play, { stage: "Doing" });
    closed(d, "Read the pots", 1);
    for (const [n, title] of ["Find a chip", "Pick a cell", "Write it down"].entries())
      closed(d, title, 9 + n);
    d.claim(jack, -5);
    d.ask(jack, "Mono or stereo?", -4);
    await open(page, d, { width, height: 900 });
    await openPicture(page);
    await choose(page, "Synth");
    await expect(view(page).locator(".epic-lane h2")).toHaveText([
      ...["Now 1", "Next 1", "Later 1", "Done 2"],
    ]);
    await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
    // What was closed last comes first, and the week before is a button.
    await expect(cards(page, done)).toHaveText(["Etch the board", "Read the pots"]);
    const older = button(column(page, done), "3 older");
    await expect(older).toHaveAttribute("aria-expanded", "false");
    await older.click();
    await expect(cards(page, done)).toHaveCount(5);
    await expect(cards(page, done).last()).toHaveText("Write it down");
    await button(column(page, done), "Hide 3 older").click();
    await expect(cards(page, done)).toHaveCount(2);
    await expect(card(page, "Read the pots").locator(".epic-says")).toHaveText("No issues");
    expect(await sideways(page)).toBe(0);

    // Agents are at work on one that comes next, and the card has the way to Now.
    const clock = card(page, "Follow a clock");
    await expect(clock).toContainText("0 of 1 done, 1 waiting for you");
    await expect(clock).toContainText("Builder has started on this");
    await page.screenshot({ path: `test-results/epics-${width}.png`, fullPage: true });
    await button(clock, "Move to Now").click();
    await expect(cards(page, "Now")).toHaveText(["Play a tune", "Follow a clock"]);
    await expect(button(clock, "Follow a clock")).toBeFocused();
    await expect(clock).toContainText("Builder is working");
    await expect(button(clock, "Move to Now")).toHaveCount(0);
    await expect(bar(page)).toContainText("Moved SY-2 to Now.");
    await button(bar(page), "Undo").click();
    await expect(cards(page, "Next")).toHaveText(["Follow a clock"]);
  });

test("a lane of the owner's own can be called Done or Ideas, and stays a lane (B152)", async ({
  page,
}) => {
  const d = await desk();
  const [mine, later] = [
    "6b0f7a3e-6a0c-4e0e-9a51-0a1f6b1c2d3e",
    "7c1f7a3e-6a0c-4e0e-9a51-0a1f6b1c2d3e",
  ];
  const lane = (id: string, name: string) => ({ id, name, color: "#5a6b63" });
  d.prefs = {
    ...d.prefs,
    lanes: [...d.prefs.lanes, lane(mine, "Done"), lane(later, "Ideas")],
  };
  const { play } = synth(d);
  const put = epic(d, "Count the parts", mine);
  epic(d, "Dream up a name", later);
  await open(page, d);
  await openPicture(page);
  await choose(page, "Synth");
  await expect(view(page).locator(".epic-lane h2")).toHaveText([
    ...["Now 1", "Next 1", "Later 1", "Done 1", "Ideas 1", "Done 1"],
  ]);
  await expect(cards(page, mine)).toHaveText(["Count the parts"]);
  await expect(cards(page, later)).toHaveText(["Dream up a name"]);
  await expect(cards(page, done)).toHaveText(["Etch the board"]);
  // Dropped there an epic is moved, and nothing is asked or closed.
  await card(page, "Play a tune").dragTo(column(page, mine), { targetPosition: { x: 60, y: 8 } });
  await expect(cards(page, mine)).toHaveText(["Play a tune", "Count the parts"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(bar(page)).toContainText("Moved SY-1 to Done.");
  expect(d.item(play)).toMatchObject({ stage: "To do", lane: mine });
  // And Hub's own column still closes one that comes from there.
  await card(page, "Count the parts").dragTo(column(page, done), {
    targetPosition: { x: 60, y: 8 },
  });
  await expect(cards(page, done)).toHaveText(["Count the parts", "Etch the board"]);
  await expect(bar(page)).toContainText("You closed “Count the parts”.");
  expect(d.item(put)).toMatchObject({ stage: "Done", lane: mine });
});

test("an epic is closed in one step, which asks what becomes of its open issues (B152)", async ({
  page,
}) => {
  const d = await desk();
  const { play, clock, box, filter, knob, trim, jack } = synth(d);
  d.claim(filter, -8);
  d.deliver(trim, -20);
  await open(page, d);
  await openPicture(page);
  await choose(page, "Synth");

  // What an agent holds and what waits for a check comes first, each with the way there.
  const over = column(page, done);
  await card(page, "Play a tune").dragTo(over, { targetPosition: { x: 60, y: 8 } });
  const ask = closing(page, "Play a tune");
  await expect(ask).toContainText("These have to be settled first.");
  await expect(ask.getByRole("listitem")).toHaveText([
    /SY-5 Tune the filter.*It's with Builder\./,
    /SY-7 Trim the oscillator.*It's waiting for your review\./,
  ]);
  await expect(button(ask, "Close epic")).toHaveCount(0);
  await page.screenshot({ path: "test-results/epic-close-first-1280.png" });
  await button(ask, /Trim the oscillator/).click();
  await expect(ask).toHaveCount(0);
  await expect(issue(page).getByRole("heading", { name: "Trim the oscillator" })).toBeFocused();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  expect(d.item(play).stage).toBe("To do");
  d.act({ type: "release", id: filter }, 1);
  d.change(trim, { parent: null }, 1);
  await page.keyboard.press("Escape");
  await hears(page);

  // The rest goes where the owner says, with one choice. By keyboard alone.
  const menu = button(view(page), "More for Play a tune");
  await menu.focus();
  await page.keyboard.press("Enter");
  await button(view(page), "Close epic").press("Enter");
  await expect(ask).toContainText("2 issues are still open.");
  const close = button(ask, "Close epic");
  await expect(close).toHaveAttribute("aria-disabled", "true");
  await expect(ask.getByRole("radio").first()).toBeFocused();
  await close.press("Enter");
  await expect(ask).toBeVisible();
  // Agents had started on one, so not all of them can be put away.
  await ask.getByRole("radio", { name: "Won't do" }).check();
  await expect(ask).toContainText("SY-5 has been started already.");
  await expect(close).toHaveAttribute("aria-disabled", "true");
  await ask.getByRole("radio", { name: "Move to another epic" }).check();
  await expect(ask).not.toContainText("has been started");
  const other = ask.getByRole("combobox", { name: "The other epic" });
  // Neither itself nor one that is closed.
  await expect(other.locator("option")).toHaveText([
    ...["Choose one", "Follow a clock", "Print the case"],
  ]);
  await expect(close).toHaveAttribute("aria-disabled", "true");
  await other.selectOption("Print the case");
  // With the list open, Escape and a click outside close only the list. Then they ask first (B168).
  const forget = page.getByRole("alertdialog");
  for (const leave of [() => page.keyboard.press("Escape"), () => page.mouse.click(6, 500)]) {
    await other.click();
    await expect(page.locator("select:open")).toHaveCount(1);
    await leave();
    await expect(forget).toHaveCount(0);
    await expect(ask).toBeVisible();
    await leave();
    await expect(forget).toContainText("Leave the epic open and discard your choice?");
    await button(forget, "Go back").click();
    await expect(other).toHaveValue(box);
  }
  await page.screenshot({ path: "test-results/epic-close-1280.png" });
  await close.click();
  await expect(cards(page, done)).toHaveText(["Play a tune", "Etch the board"]);
  await expect(bar(page)).toContainText(
    "You closed “Play a tune”. The 2 open issues are in “Print the case” now.",
  );
  expect(d.item(play).stage).toBe("Done");
  expect([filter, knob].map((id) => d.item(id).parent)).toEqual([box, box]);
  await expect(card(page, "Print the case")).toContainText("0 of 2 done");
  await button(bar(page), "Undo").last().click();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(bar(page)).toContainText(
    "Undone. SY-1 is open again. SY-5 and SY-6 are back as before too.",
  );
  expect([filter, knob].map((id) => d.item(id).parent)).toEqual([play, play]);

  // Escape leaves everything as it is, and the focus where it was.
  await menu.focus();
  await page.keyboard.press("Enter");
  await button(view(page), "Close epic").press("Enter");
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);

  // With everything done nothing is asked, and it can be opened again where the owner wants it.
  d.change(jack, { stage: "Done" }, 2);
  await hears(page);
  await button(view(page), "More for Follow a clock").click();
  await button(card(page, "Follow a clock"), "Close epic").click();
  await expect(cards(page, done)).toHaveText(["Follow a clock", "Etch the board"]);
  await expect(button(view(page), "More for Follow a clock")).toBeVisible();
  await button(view(page), "More for Follow a clock").click();
  await button(card(page, "Follow a clock"), "Reopen under Later").click();
  await expect(cards(page, "Later")).toHaveText(["Follow a clock", "Print the case"]);
  await expect(bar(page)).toContainText("You reopened SY-2, under Later.");
  expect(d.item(clock)).toMatchObject({ stage: "To do", lane: "Later" });
  await button(bar(page), "Undo").last().click();
  await expect(cards(page, done)).toHaveText(["Follow a clock", "Etch the board"]);
  expect(d.item(clock)).toMatchObject({ stage: "Done", lane: "Next" });
});

test("closing an epic fits in a window 390 wide (B152)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d, { width: 390, height: 780 });
  await openPicture(page);
  await button(view(page), "More for Play a tune").click();
  await button(card(page, "Play a tune"), "Close epic").click();
  const ask = closing(page, "Play a tune");
  await ask.getByRole("radio", { name: "Move to another epic" }).check();
  expect(await sideways(page)).toBe(0);
  expect(await ask.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.screenshot({ path: "test-results/epic-close-390.png" });
});

for (const width of [1280, 390])
  test(`closing an epic names a step an agent has, and an epic in it, in a window ${width} wide (B152)`, async ({
    page,
  }) => {
    const d = await desk();
    const { play, clock, filter } = synth(d);
    const step = d.issue("Solder the filter", { kind: "Subtask", parent: filter });
    const loop = epic(d, "Make a loop", "Later", { parent: play });
    const bars = d.issue("Record four bars", { parent: loop });
    d.claim(step, -8);
    await open(page, d, { width, height: 900 });
    await openPicture(page);
    const close = async () => {
      await button(view(page), "More for Play a tune").click();
      await button(card(page, "Play a tune"), "Close epic").click();
    };
    await close();
    // The step is in no list of the epic, so it says what it's part of, and leads there.
    const ask = closing(page, "Play a tune");
    await expect(ask).toContainText("This has to be settled first.");
    await expect(ask.getByRole("listitem")).toHaveText([
      /SY-\d+ Solder the filter.*It's part of SY-5, and is with Builder\./,
    ]);
    await page.screenshot({ path: `test-results/epic-close-step-${width}.png` });
    expect(await ask.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await button(ask, /Solder the filter/).click();
    await expect(issue(page).getByRole("heading", { name: "Solder the filter" })).toBeFocused();
    expect(d.item(filter).suggestion).toBeUndefined();
    d.act({ type: "release", id: step }, 1);
    await page.keyboard.press("Escape");
    await hears(page);

    // The epic in it is asked about like an issue, and Won't do never takes along what is in it.
    await close();
    await expect(ask).toContainText("4 issues and epics are still open.");
    await expect(ask.getByRole("listitem").last()).toHaveText(
      /Make a loop.*A separate epic, with 1 open issue\./,
    );
    await ask.getByRole("radio", { name: "Won't do" }).check();
    await expect(ask.getByRole("status")).toContainText(/has an open issue in it/);
    await expect(button(ask, "Close epic")).toHaveAttribute("aria-disabled", "true");
    await ask.getByRole("radio", { name: "Move to another epic" }).check();
    const other = ask.getByRole("combobox", { name: "The other epic" });
    await expect(other.locator("option")).toHaveText([
      ...["Choose one", "Follow a clock", "Print the case"],
    ]);
    await other.selectOption("Follow a clock");
    await page.screenshot({ path: `test-results/epic-close-inner-${width}.png` });
    expect(await ask.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await button(ask, "Close epic").click();
    await expect(bar(page)).toContainText(
      "You closed “Play a tune”. The 4 open issues and epics are in “Follow a clock” now.",
    );
    expect(d.item(play).stage).toBe("Done");
    expect(d.item(loop)).toMatchObject({ parent: clock, stage: "To do" });
    expect(d.item(bars)).toMatchObject({ parent: loop, stage: "To do" });
    await button(bar(page), "Undo").last().click();
    await expect(bar(page)).toContainText(
      "Undone. SY-1 is open again. SY-5, SY-6, SY-7 and 1 more are back as before too.",
    );
    expect(d.item(loop).parent).toBe(play);
  });

test("everywhere else an epic says when it comes, and it has no place on the board (B152)", async ({
  page,
}) => {
  const d = await desk();
  const { play } = synth(d);
  d.change(play, { stage: "Doing" });
  await open(page, d);
  await openPicture(page);
  await choose(page, "Synth");
  // On its page its lane stands where an issue has its status.
  await button(card(page, "Play a tune"), "Play a tune").click();
  const when = view(page).getByRole("combobox", { name: "Roadmap", exact: true });
  await expect(when).toHaveValue("Now");
  await expect(when.locator("option")).toHaveText(["Now", "Next", "Later", "Done"]);
  await expect(view(page).getByRole("combobox", { name: "Status", exact: true })).toHaveCount(0);
  await when.selectOption("Next");
  await expect(bar(page)).toContainText("Moved SY-1 to Next.");
  await when.selectOption("Done");
  await expect(closing(page, "Play a tune")).toBeVisible();
  await button(closing(page, "Play a tune"), "Leave it open").click();
  await expect(when).toHaveValue("Next");
  await button(view(page), "Back").click();
  await expect(cards(page, "Next")).toHaveText(["Play a tune", "Follow a clock"]);

  // In the list its column says so, and the filter offers the same.
  await issuesView(page, "List");
  const type = view(page).getByRole("combobox", { name: "Type" });
  await type.selectOption("Epics");
  const status = view(page).getByRole("combobox", { name: "Roadmap" });
  await expect(status.locator("option")).toContainText(["Not done", "All", "Now", "Next"]);
  await expect(issueRow(page, "Play a tune").locator(".issue-state")).toHaveText("Next");
  await status.selectOption("Later");
  await expect(view(page).locator("[data-row]")).toHaveCount(1);
  await expect(issueRow(page, "Print the case")).toBeVisible();
  await page.screenshot({ path: "test-results/epics-list-1280.png" });

  // The board is for issues. It has neither epics nor their type, and shows the issues instead.
  await issuesView(page, "Board");
  await expect(type).toHaveValue("work");
  await expect(type.locator("option", { hasText: "Epics" })).toHaveCount(0);
  await expect(issueRow(page, "Print the case")).toHaveCount(0);
  await expect(issueRow(page, "Tune the filter")).toBeVisible();

  // Search says it as well.
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("Play a tune");
  await expect(search.getByRole("option", { name: /Play a tune/ })).toContainText("Epic, Next");
});

for (const width of [1280, 390])
  test(`one epic narrows the list, the board and the backlog, in a window ${width} wide (B152)`, async ({
    page,
  }) => {
    const d = await desk();
    const { play } = synth(d);
    d.issue("Buy screws");
    d.issue("A long title that has to share its line with the epic that it belongs to", {
      parent: play,
      priority: "Low",
    });
    await open(page, d, { width, height: 900 });
    await goTo(page, "Issues");
    await issuesView(page, "List");
    await choose(page, "Synth");
    const narrow = view(page).getByRole("combobox", { name: "Epic" });
    await expect(narrow.locator("option")).toHaveText([
      ...["Any epic", "No epic", "Play a tune", "Follow a clock", "Print the case"],
    ]);
    // Each row says which epic it is in, and one in none says nothing.
    const inEpic = (title: string) => issueRow(page, title).locator(".issue-epic");
    await expect(inEpic("Tune the filter")).toHaveText("Play a tune");
    await expect(inEpic("Wire the jack")).toHaveText("Follow a clock");
    await expect(inEpic("Buy screws")).toHaveCount(0);
    expect(await sideways(page)).toBe(0);
    await page.screenshot({ path: `test-results/epic-filter-list-${width}.png` });
    await issuesView(page, "Board");
    await page.screenshot({ path: `test-results/epic-filter-board-${width}.png` });
    await issuesView(page, "Backlog");
    expect(await sideways(page)).toBe(0);
    await page.screenshot({ path: `test-results/epic-filter-backlog-${width}.png` });
    await issuesView(page, "List");

    // With one chosen that would say nothing new.
    await narrow.selectOption("Play a tune");
    await expect(issueRow(page, "Tune the filter")).toBeVisible();
    await expect(issueRow(page, "Wire the jack")).toHaveCount(0);
    await expect(view(page).locator(".issue-epic")).toHaveCount(0);
    // It holds in every view, and for what is planned next each keeps its number.
    await issuesView(page, "Board");
    await expect(narrow).toHaveValue(new RegExp(`${play}$`));
    await expect(issueRow(page, "Wire the jack")).toHaveCount(0);
    await issuesView(page, "Backlog");
    await expect(narrow).toHaveValue(new RegExp(`${play}$`));
    await expect(issueRow(page, "Wire the jack")).toHaveCount(0);
    const rows = view(page).locator(".issue-backlog ol>li");
    const numbers = () => rows.locator(".issue-at").allTextContents();
    await expect(rows.locator("[data-pick]")).toHaveText([
      ...["Smooth the knob", "Tune the filter", "Trim the oscillator", /^A long title/],
    ]);
    expect(await numbers()).toEqual(["1", "2", "3", "6"]);
    // One goes right after the next that shows, past those that don't.
    await button(view(page), "Move Trim the oscillator down").click();
    await expect(rows.locator("[data-pick]")).toHaveText([
      ...["Smooth the knob", "Tune the filter", /^A long title/, "Trim the oscillator"],
    ]);
    await expect.poll(numbers).toEqual(["1", "2", "5", "6"]);
    await expect(button(view(page), "Move Trim the oscillator up")).toBeFocused();
    await narrow.selectOption("No epic");
    await expect(rows.locator("[data-pick]")).toHaveText(["Buy screws"]);
    await narrow.selectOption("Print the case");
    await expect(view(page)).toContainText("Nothing in the backlog matches this filter.");
  });
