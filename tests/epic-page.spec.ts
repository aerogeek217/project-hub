import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, openPicture, placed, sideways } from "./fixtures/idea-page";
import {
  choose,
  entry,
  goTo,
  issue,
  issueRow,
  issuesView,
  openPart,
  openProject,
  projectLink,
  topBar,
  view,
} from "./fixtures/nav";

/* The page of one epic (W21, B152): its issues by what needs the owner, and what the owner does
   with them there. A stubbed desktop answers by the store's rules. Everything is made up. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Locator | Page, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
/** A part of the page, by its ID, and the titles in it. */
const part = (page: Page, id: string) => view(page).locator(`[data-part="${id}"]`).first();
const titles = (page: Page, id: string) =>
  view(page).locator(`.epic-part[data-part="${id}"] [data-pick]`);
const heading = (page: Page) => view(page).getByRole("heading", { level: 1 });
const card = (page: Page, title: string) =>
  view(page).locator(".epic-card", { has: page.getByRole("button", { name: title, exact: true }) });

/** A synth whose tune has an issue in every part of the page. */
function synth(d: IdeaDesk) {
  const epic = (title: string, lane: string, more: object = {}) =>
    d.issue(title, { kind: "Epic", lane, ...more });
  const tune = epic("Play a tune", "Now", { description: "It plays one tune on its own." });
  const box = epic("Print the case", "Later");
  const inTune = { parent: tune };
  const trim = d.issue("Trim the oscillator", { ...inTune, priority: "High" });
  const filter = d.issue("Tune the filter", inTune);
  const knob = d.issue("Smooth the knob", { ...inTune, priority: "High" });
  const jack = d.issue("Wire the jack", inTune);
  const pots = d.issue("Read the pots", { ...inTune, dependencies: [jack] });
  const paint = d.issue("Paint the case in two colors", inTune);
  d.decide(paint, { outcome: "park" }, -5, "");
  const panel = d.issue("Draw the panel", { ...inTune, stage: "Done" });
  const cell = d.issue("Pick a cell", { ...inTune, stage: "Done" });
  const squeak = d.bug("The knob squeaks when it's cold", "", { agent: "", fields: inTune });
  d.issue("Buy screws");
  d.claim(filter, -8);
  d.deliver(trim, -20);
  return { tune, box, trim, filter, knob, jack, pots, paint, panel, cell, squeak };
}
/** From the card to the page of the tune. */
async function openTune(page: Page) {
  await openPicture(page);
  await choose(page, "Synth");
  await button(card(page, "Play a tune"), "Play a tune").click();
  await expect(heading(page)).toHaveText("Play a tune");
}

for (const width of [1280, 390])
  test(`an epic is a page with its issues by what they need, in a window ${width} wide (W21, B152)`, async ({
    page,
  }) => {
    const d = await desk();
    const { trim } = synth(d);
    await open(page, d, { width, height: 900 });
    await openPicture(page);
    await choose(page, "Synth");
    // The card and the page say the same.
    const going = "2 of 7 done, 2 waiting for you, Builder is working";
    await expect(card(page, "Play a tune")).toContainText("2 of 7 done, 2 waiting for you");
    await button(card(page, "Play a tune"), "Play a tune").click();
    await expect(heading(page)).toHaveText("Play a tune");
    await expect(heading(page)).toBeFocused();
    await expect(view(page).locator(".epic-line p")).toHaveText(going);
    await expect(view(page).getByRole("combobox", { name: "Roadmap", exact: true })).toHaveValue(
      "Now",
    );
    await expect(view(page).locator(".epic-part>:is(h2,summary)")).toHaveText([
      ...["Needs you 2", "In progress 1", "Up next 3", "Not planned yet 1", "Done 2"],
      "About this epic",
    ]);
    await expect(titles(page, "needs")).toHaveText([
      "Trim the oscillator",
      "The knob squeaks when it's cold",
    ]);
    await expect(titles(page, "doing")).toHaveText(["Tune the filter"]);
    // In the order of the backlog.
    await expect(titles(page, "next")).toHaveText([
      ...["Smooth the knob", "Wire the jack", "Read the pots"],
    ]);
    await expect(titles(page, "later")).toHaveText(["Paint the case in two colors"]);
    await expect(issueRow(page, "Read the pots")).toContainText("Blocked by SY-6");
    await expect(issueRow(page, "Paint the case")).toContainText("Kept for later");
    // What is done is folded away, latest first.
    await expect(titles(page, "done")).toHaveCount(0);
    await part(page, "done").locator("summary").click();
    await expect(titles(page, "done")).toHaveCount(2);
    expect(await sideways(page)).toBe(0);
    await page.setViewportSize({ width, height: 1400 });
    await page.screenshot({ path: `test-results/epic-page-${width}.png` });
    await page.setViewportSize({ width, height: 900 });

    // An issue opens beside it, or over it where there is no room, and Back is where they were.
    const row = issueRow(page, "Trim the oscillator");
    await button(row, "Trim the oscillator").click();
    await expect(issue(page).getByRole("heading", { name: "Trim the oscillator" })).toBeFocused();
    await expect(row).toHaveAttribute("data-current", "true");
    await page.screenshot({ path: `test-results/epic-page-beside-${width}.png` });
    expect(await sideways(page)).toBe(0);
    if (width < 900) await button(issue(page), "Back to epic").click();
    else await page.keyboard.press("Escape");
    await expect(issue(page)).toHaveCount(0);
    await expect(button(row, "Trim the oscillator")).toBeFocused();
    // What waits has one button, which leads to where it is answered and answers nothing itself.
    await button(row, `Review: SY-3 Trim the oscillator`).click();
    await expect(view(page).getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
    expect(d.item(trim).stage).toBe("Review");
  });

test("an epic opens as this page from everywhere, and Back leads there again (W21, B152)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = synth(d);
  d.need("It plays in tune", { capability: tune });
  await open(page, d);
  const back = () => button(view(page), "Back").click();
  const isOpen = async () => {
    await expect(heading(page)).toHaveText("Play a tune");
    await expect(view(page).locator(".epic-part").first()).toBeVisible();
    await expect(issue(page)).toHaveCount(0);
  };
  // Search, from any page.
  await goTo(page, "Agents");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("Play a tune");
  await search.getByRole("option", { name: /Play a tune/ }).click();
  await isOpen();
  await expect(topBar(page)).toContainText("Only Synth");
  await back();
  await expect(view(page).getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();

  // The Epic field of an issue, which stands beside the list again after Back.
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await button(issueRow(page, "Smooth the knob"), "Smooth the knob").click();
  await button(issue(page), "Open SY-1").click();
  await isOpen();
  await back();
  await expect(issueRow(page, "Smooth the knob")).toBeVisible();
  await expect(issue(page).getByRole("heading", { name: "Smooth the knob" })).toBeVisible();

  // The list of issues has epics as well.
  await page.keyboard.press("Escape");
  await view(page).getByRole("combobox", { name: "Type" }).selectOption("Epics");
  await button(issueRow(page, "Play a tune"), "Play a tune").click();
  await isOpen();
  await back();
  await expect(button(issueRow(page, "Play a tune"), "Play a tune")).toBeFocused();

  // The page of its project, which it then belongs to.
  await goTo(page, "Projects");
  await openProject(page);
  await projectLink(page, "Epics");
  await button(card(page, "Play a tune"), "Play a tune").click();
  await isOpen();
  await expect(entry(page, "Projects")).toHaveAttribute("aria-current", "true");
  await button(view(page).locator(".crumbs"), "Synth").click();
  await expect(button(card(page, "Play a tune"), "Play a tune")).toBeVisible();
  // And the requirement it is there for.
  await openProject(page);
  const needs = await openPart(page, "Requirements");
  await needs
    .getByRole("button", { name: /Play a tune/ })
    .first()
    .click();
  await isOpen();
  await back();
  await expect(view(page)).toHaveAccessibleName("Synth");
});

test("a title and Enter add one issue after another to the epic (B152)", async ({ page }) => {
  const d = await desk();
  const { tune, box } = synth(d);
  const lid = d.issue("Smooth the lid", { parent: box });
  await open(page, d);
  await openTune(page);
  await button(view(page), "Add an issue").first().click();
  const field = view(page).getByRole("combobox", { name: /^Title of a new issue/ });
  await expect(field).toBeFocused();
  await field.fill("Fit the feet");
  await page.keyboard.press("Enter");
  await expect(titles(page, "next")).toContainText(["Fit the feet"]);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(bar(page)).toContainText(/Added SY-\d+ to the backlog\./);
  await field.fill("Sand the feet");
  await page.keyboard.press("Enter");
  await expect(titles(page, "next")).toHaveCount(5);
  // The bar keeps one line for them, about the last.
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(1);
  await button(bar(page), "Undo").click();
  await expect(titles(page, "next")).toHaveText([
    ...["Smooth the knob", "Wire the jack", "Read the pots", "Fit the feet"],
  ]);

  // Its number brings an issue that is there already, and so do words of its title.
  await field.fill("SY-13");
  const found = view(page).getByRole("listbox", { name: "Existing issues" });
  await expect(found.getByRole("option")).toHaveText(["SY-13 Smooth the lidIn Print the case"]);
  await expect(button(view(page), "Move here")).toBeVisible();
  await page.screenshot({ path: "test-results/epic-add-1280.png" });
  await page.keyboard.press("Enter");
  await expect(titles(page, "next")).toContainText(["Smooth the lid"]);
  expect(d.item(lid).parent).toBe(tune);
  await expect(field).toBeFocused();
  await field.fill("screws");
  await expect(found.getByRole("option")).toHaveText([/Buy screws/]);
  // Enter alone makes a new one. The arrows choose what is there.
  await expect(button(view(page), "Add")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(found.getByRole("option")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(titles(page, "next")).toContainText(["Buy screws"]);
  // One that can't come says why, and nothing is made in its place.
  await field.fill("SY-4");
  await expect(found.getByRole("option")).toContainText("It's already in this epic.");
  await page.keyboard.press("Enter");
  await expect(view(page).locator(".epic-added")).toHaveText("SY-4 is already in this epic.");
  await expect(field).toHaveValue("SY-4");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(button(view(page), "Add an issue").last()).toBeFocused();
});

test("all that the panel said of an epic is on its page, folded away (B152)", async ({ page }) => {
  const d = await desk();
  const { tune } = synth(d);
  d.need("It plays in tune", { capability: tune });
  await open(page, d);
  await openTune(page);
  const about = part(page, "about");
  await about.locator("summary").first().click();
  await expect(about).toContainText("It plays one tune on its own.");
  await expect(about.getByRole("region", { name: "Requirements" })).toContainText(
    "It plays in tune",
  );
  await expect(about.locator("summary")).toContainText(["About this epic", "History", "Details"]);
  await page.setViewportSize({ width: 1280, height: 1300 });
  await page.screenshot({ path: "test-results/epic-about-1280.png" });
  // What it takes to be done is a page of its own, and Back finds this open as it was.
  await button(about, /It plays in tune/).click();
  await expect(heading(page)).not.toHaveText("Play a tune");
  await button(view(page), "Back").click();
  await expect(about).toContainText("It plays one tune on its own.");

  // The form for all of its fields stands beside the page, and closes onto it.
  await button(view(page), "More for this epic").click();
  await button(view(page), "Edit").click();
  const title = issue(page).getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Play a tune");
  await title.fill("Play two tunes");
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Play two tunes");
  await expect(issue(page)).toHaveCount(0);
});

test("nothing moves on an epic's page while agents write (W21, B141, B152)", async ({ page }) => {
  const d = await desk();
  const { tune, knob, jack } = synth(d);
  await open(page, d);
  await openTune(page);
  await button(view(page), "Add an issue").first().click();
  const field = view(page).getByRole("combobox", { name: /^Title of a new issue/ });
  await field.fill("Fit the f");
  await issueRow(page, "Wire the jack").hover();
  const had = await placed(page);
  d.claim(knob, 0);
  d.deliver(jack, 0);
  d.bug("The case creaks", "", { fields: { parent: tune } });
  await hears(page);
  // Each row says at once what has become of it. The numbers are as of now.
  await expect(issueRow(page, "Smooth the knob")).toContainText("In progress now");
  await expect(issueRow(page, "Wire the jack")).toContainText("Waiting for you now");
  await expect(view(page).locator(".epic-part>h2")).toHaveText([
    ...["Needs you 4", "In progress 2", "Up next 1", "Not planned yet 1"],
  ]);
  expect(await placed(page)).toEqual(had);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Fit the f");
  await page.screenshot({ path: "test-results/epic-still-1280.png" });
  await button(view(page), "Show new changes").click();
  await expect(titles(page, "doing")).toHaveText(["Smooth the knob", "Tune the filter"]);
  await expect(field).toHaveValue("Fit the f");
});

test("an epic under Later says that agents leave it alone (B152)", async ({ page }) => {
  const d = await desk();
  const { box } = synth(d);
  const lid = d.issue("Smooth the lid", { parent: box });
  d.bug("The lid creaks", "", { agent: "", fields: { parent: box } });
  const color = d.issue("Pick a color", { parent: box, kind: "Epic", lane: "Next" });
  await open(page, d);
  await openPicture(page);
  await button(card(page, "Print the case"), "Print the case").click();
  await expect(view(page)).toContainText(
    "While the epic is under Later, agents won't work on these issues.",
  );
  await page.screenshot({ path: "test-results/epic-later-1280.png" });
  // What an agent has started goes on, so the line doesn't say that they leave everything alone.
  d.change(box, { lane: "Now" }, 1);
  d.claim(lid, 1);
  d.change(box, { lane: "Later" }, 2);
  await hears(page);
  await expect(view(page)).toContainText("Builder is working");
  await expect(view(page)).toContainText(
    "While the epic is under Later, agents only finish work that's already started.",
  );
  await expect(view(page)).not.toContainText("agents won't work on these issues");
  await page.screenshot({ path: "test-results/epic-later-begun-1280.png" });
  // What nobody has planned goes to the epic, since the backlog doesn't have it.
  await button(view(page), "Add SY-14 to the epic").click();
  await expect(bar(page)).toContainText("You planned SY-14 under SY-2.");
  // Another epic in it has a page of its own, and this one is on the way back.
  await button(part(page, "inside"), "Pick a color").click();
  await expect(heading(page)).toHaveText("Pick a color");
  await expect(view(page)).toContainText("No issues");
  // One that won't be done says so, with the way to what became of it.
  d.act({ type: "dismiss", id: color }, 1);
  await hears(page);
  await expect(view(page)).toContainText("This epic is no longer planned.");
  await button(view(page), "Open it").click();
  await expect(issue(page).getByRole("heading", { name: "Pick a color" })).toBeVisible();
  await page.keyboard.press("Escape");
  await button(view(page), "Back").click();
  await expect(heading(page)).toHaveText("Print the case");
  await view(page).getByRole("combobox", { name: "Roadmap", exact: true }).selectOption("Now");
  await expect(view(page)).not.toContainText("agents won't work on these issues");
});

test("j, k, Enter and Escape are enough on an epic's page (W6, B152)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openTune(page);
  await page.keyboard.press("j");
  await expect(titles(page, "needs").first()).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(titles(page, "doing").first()).toBeFocused();
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("heading", { level: 2 }).first()).toContainText("The knob");
  await page.keyboard.press("Escape");
  await expect(titles(page, "needs").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(card(page, "Play a tune"), "Play a tune")).toBeFocused();
});

/** A choice in a row, by what it changes and of which issue. */
const choice = (page: Page, name: string) =>
  view(page).getByRole("combobox", { name, exact: true });
/** Chooses in a row, as an owner does who has the focus there. */
async function pick(page: Page, name: string, to: string) {
  await choice(page, name).focus();
  await choice(page, name).selectOption(to);
}
/** What the "…" of an issue has. */
async function menuOf(page: Page, name: string) {
  const more = button(view(page), `More for ${name}`);
  await more.click();
  return more.locator("xpath=..").getByRole("list");
}

test("status, priority and who change right in the row (W21, B152)", async ({ page }) => {
  const d = await desk();
  const { knob, jack } = synth(d);
  await open(page, d);
  await openTune(page);
  // The row goes where it belongs, and the focus with it.
  await pick(page, "Status of SY-5", "Start it myself");
  await expect(titles(page, "doing")).toHaveText(["Smooth the knob", "Tune the filter"]);
  await expect(choice(page, "Status of SY-5")).toBeFocused();
  await expect(bar(page)).toContainText(/You're working on SY-5 until \d+:\d+ [AP]M\./);
  expect(d.item(knob)).toMatchObject({ stage: "Doing", worker: { name: "Owner" } });
  await button(bar(page), "Undo").last().click();
  await expect(titles(page, "next").first()).toHaveText("Smooth the knob");

  await pick(page, "Priority of SY-6", "Low");
  await expect(issueRow(page, "Wire the jack").locator(".epic-priority")).toContainText("Low");
  await expect(bar(page)).toContainText("Set the priority of SY-6 to Low.");
  expect(d.item(jack).priority).toBe("Low");
  const who = choice(page, "Assignee of SY-6");
  await expect(who.locator("option")).toHaveText([
    ...["Unassigned", "You", "Builder (agent)", "Someone else…"],
  ]);
  await pick(page, "Assignee of SY-6", "You");
  await expect(issueRow(page, "Wire the jack").locator(".epic-who")).toContainText("You");
  await expect(who).toBeFocused();
  // Someone Hub doesn't know yet has a form in the panel.
  await who.selectOption("Someone else…");
  await issue(page).getByLabel("Name", { exact: true }).fill("Sam");
  await button(issue(page), "Assign").click();
  await expect(issueRow(page, "Wire the jack").locator(".epic-who")).toContainText("Sam");
  await page.keyboard.press("Escape");

  // What an agent works on is theirs, and what waits has its one button in place of a status.
  for (const name of ["Status of SY-4", "Priority of SY-4", "Assignee of SY-4", "Status of SY-3"])
    await expect(choice(page, name)).toHaveCount(0);
  await expect(button(view(page), "Review: SY-3 Trim the oscillator")).toBeVisible();
  await choice(page, "Priority of SY-3").selectOption("Low");
  await expect(issueRow(page, "Trim the oscillator").locator(".epic-priority")).toContainText(
    "Low",
  );
  // One that an agent has taken a moment ago isn't taken from them, and the bar says why.
  d.claim(knob, 0);
  await choice(page, "Priority of SY-5").selectOption("Low");
  await expect(bar(page)).toContainText("SY-5 is with Builder.");
  expect(d.item(knob).priority).toBe("High");

  // What is done goes back to work here too.
  await part(page, "done").locator("summary").click();
  await choice(page, "Status of SY-9").selectOption({ label: "Reopen" });
  await expect(titles(page, "next")).toContainText(["Draw the panel"]);
});

test("the rest is under … in the row, or says there why it can't be done (B152)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, box, filter, knob, jack, pots } = synth(d);
  await open(page, d);
  await openTune(page);
  const knobs = await menuOf(page, "SY-5 Smooth the knob");
  await expect(knobs.getByRole("button")).toHaveText([
    "Move down",
    "Change epic…",
    "Remove from epic",
    "Put on hold…",
    "Keep for later",
    "Won't do",
  ]);
  await page.screenshot({ path: "test-results/epic-row-menu-1280.png" });
  await button(knobs, "Change epic…").click();
  const ask = page.getByRole("dialog", { name: "Move SY-5 to another epic" });
  await expect(ask.getByRole("listitem")).toHaveText(["Print the case Later"]);
  await page.screenshot({ path: "test-results/epic-move-1280.png" });
  await ask.getByRole("button", { name: /Print the case/ }).click();
  await expect(issueRow(page, "Smooth the knob")).toHaveCount(0);
  await expect(bar(page)).toContainText("Moved SY-5 to “Print the case”.");
  expect(d.item(knob).parent).toBe(box);
  // It is gone from here, so the next one has the focus.
  await expect(titles(page, "next").first()).toBeFocused();
  await button(bar(page), "Undo").last().click();
  await expect(titles(page, "next").first()).toHaveText("Smooth the knob");
  expect(d.item(knob).parent).toBe(tune);

  // Why something is on hold is asked, since agents read it.
  await button(await menuOf(page, "SY-6 Wire the jack"), "Put on hold…").click();
  const why = page.getByRole("dialog", { name: "Why are you putting SY-6 on hold?" });
  await expect(why.getByRole("textbox", { name: "Reason" })).toBeFocused();
  await button(why, "Put on hold").press("Enter");
  await expect(why).toBeVisible();
  await why.getByRole("textbox", { name: "Reason" }).fill("Waiting for parts");
  // Neither Escape nor a click outside loses the reason (B168).
  for (const leave of [() => page.keyboard.press("Escape"), () => page.mouse.click(6, 500)]) {
    await leave();
    await button(page.getByRole("alertdialog"), "Keep writing").click();
  }
  await why.getByRole("textbox", { name: "Reason" }).press("Enter");
  await expect(issueRow(page, "Wire the jack")).toContainText("On hold: Waiting for parts");
  await button(await menuOf(page, "SY-6 Wire the jack"), "Take off hold").click();
  await expect(issueRow(page, "Wire the jack")).not.toContainText("On hold");
  expect(d.item(jack).hold).toBeFalsy();

  // Kept for later and not done at all are both to be undone.
  await button(await menuOf(page, "SY-7 Read the pots"), "Keep for later").click();
  await expect(titles(page, "later")).toContainText(["Read the pots"]);
  await expect(issueRow(page, "Read the pots")).toContainText("Kept for later");
  await button(view(page), "Add SY-7 to the backlog").click();
  await expect(titles(page, "next")).toContainText(["Read the pots"]);
  await button(await menuOf(page, "SY-7 Read the pots"), "Won't do").click();
  await expect(issueRow(page, "Read the pots")).toHaveCount(0);
  await button(bar(page), "Undo").last().click();
  await expect(titles(page, "next")).toContainText(["Read the pots"]);
  expect(d.item(pots)).toMatchObject({ suggestion: "accepted", lane: "Next", parent: tune });

  // What an agent has is theirs. That is said once, and pressing does nothing.
  const held = await menuOf(page, "SY-4 Tune the filter");
  await expect(held).toContainText("It's with Builder.");
  await expect(held.getByText("It's with Builder.")).toHaveCount(1);
  await expect(button(held, "Won't do")).toHaveAttribute("aria-disabled", "true");
  await button(held, "Won't do").press("Enter");
  await expect(held).toBeVisible();
  await page.screenshot({ path: "test-results/epic-row-held-1280.png" });
  expect(d.item(filter).suggestion).not.toBe("dismissed");
  await page.keyboard.press("Escape");
  await expect(button(view(page), "More for SY-4 Tune the filter")).toBeFocused();
});

test("what nobody has planned goes to the backlog with one button (B152)", async ({ page }) => {
  const d = await desk();
  const { squeak, paint } = synth(d);
  await open(page, d);
  await openTune(page);
  await button(view(page), "Add SY-11 to the backlog").click();
  await expect(titles(page, "next")).toContainText(["The knob squeaks when it's cold"]);
  await expect(view(page).locator(".epic-line p")).toContainText("2 of 8 done, 1 waiting for you");
  expect(d.item(squeak).suggestion).toBe("accepted");
  await button(bar(page), "Undo").last().click();
  await expect(titles(page, "needs")).toContainText(["The knob squeaks when it's cold"]);
  // What was kept for later has the same button.
  await button(view(page), "Add SY-8 to the backlog").click();
  await expect(titles(page, "next")).toContainText(["Paint the case in two colors"]);
  expect(d.item(paint)).toMatchObject({ suggestion: "accepted", stage: "To do" });
});

test("dragging and Alt with the arrows change the one order of the backlog (B152)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openTune(page);
  const next = titles(page, "next");
  await expect(next).toHaveText(["Smooth the knob", "Wire the jack", "Read the pots"]);
  await next.first().focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(next).toHaveText(["Wire the jack", "Smooth the knob", "Read the pots"]);
  await expect(next.nth(1)).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(next).toHaveText(["Wire the jack", "Read the pots", "Smooth the knob"]);
  // At the end it stays.
  await page.keyboard.press("Alt+ArrowDown");
  await expect(next).toHaveText(["Wire the jack", "Read the pots", "Smooth the knob"]);
  await issueRow(page, "Read the pots").dragTo(issueRow(page, "Wire the jack"), {
    ...{ sourcePosition: { x: 300, y: 10 }, targetPosition: { x: 300, y: 4 } },
  });
  await expect(next).toHaveText(["Read the pots", "Wire the jack", "Smooth the knob"]);
  // For a finger it is under "…".
  await button(await menuOf(page, "SY-6 Wire the jack"), "Move up").click();
  await expect(next).toHaveText(["Wire the jack", "Read the pots", "Smooth the knob"]);
  await button(view(page).locator(".crumbs"), "Epics").click();
  await issuesView(page, "Backlog");
  await expect(view(page).locator(".issue-backlog ol [data-pick]")).toHaveText([
    ...["Wire the jack", "Read the pots", "Smooth the knob", "Buy screws"],
  ]);
});

/** The box of an issue, the bar for all that are ticked, and one of its menus. */
const boxOf = (page: Page, name: string) =>
  view(page).getByRole("checkbox", { name: `Select ${name}`, exact: true });
const ticked = (page: Page) => view(page).getByRole("region", { name: "Selected issues" });
async function forAll(page: Page, name: string) {
  const menu = button(ticked(page), name);
  await menu.click();
  return menu.locator("xpath=..").getByRole("list");
}

test("several issues change at once, and what doesn't fit is named and stays ticked (W21, B152)", async ({
  page,
}) => {
  const d = await desk();
  const { trim, knob, jack, paint } = synth(d);
  await open(page, d);
  await openTune(page);
  // Nothing to tick where the owner can't change anything.
  await expect(view(page).getByRole("checkbox")).toHaveCount(6);
  await expect(boxOf(page, "SY-4 Tune the filter")).toHaveCount(0);
  await expect(ticked(page)).toHaveCount(0);
  await boxOf(page, "SY-5 Smooth the knob").check();
  await boxOf(page, "SY-6 Wire the jack").check();
  await expect(ticked(page)).toContainText("2 selected");
  await page.screenshot({ path: "test-results/epic-ticked-1280.png" });
  const low = await forAll(page, "Priority");
  await low.getByRole("button", { name: "Low", exact: true }).click();
  for (const title of ["Smooth the knob", "Wire the jack"])
    await expect(issueRow(page, title).locator(".epic-priority")).toContainText("Low");
  await expect(bar(page)).toContainText("Set the priority of 2 issues to Low.");
  await expect(ticked(page)).toHaveCount(0);
  await button(bar(page), "Undo").click();
  await expect(issueRow(page, "Smooth the knob").locator(".epic-priority")).toContainText("High");
  expect(d.item(jack).priority).toBeFalsy();
  // They are ticked again, to do something else with them (B166).
  await expect(ticked(page)).toContainText("2 selected");

  // How many of them each choice fits is there before the owner makes it.
  for (const name of ["SY-3 Trim the oscillator", "SY-5 Smooth the knob", "SY-6 Wire the jack"])
    await boxOf(page, name).check();
  await boxOf(page, "SY-8 Paint the case in two colors").check();
  const more = await forAll(page, "More");
  await expect(more.getByRole("button")).toHaveText([
    ...["Put on hold…2 of 4", "Keep for later3 of 4", "Won't do3 of 4"],
  ]);
  await page.screenshot({ path: "test-results/epic-ticked-more-1280.png" });
  await more.getByRole("button", { name: /^Won't do/ }).click();
  await expect(titles(page, "next")).toHaveText(["Read the pots"]);
  await expect(bar(page)).toContainText("SY-3 is waiting for your review.");
  await expect(ticked(page)).toContainText("1 selected");
  await expect(boxOf(page, "SY-3 Trim the oscillator")).toBeChecked();
  await page.screenshot({ path: "test-results/epic-ticked-left-1280.png" });
  for (const id of [knob, jack, paint]) expect(d.item(id).suggestion).toBe("dismissed");
  expect(d.item(trim).suggestion).not.toBe("dismissed");
  await button(bar(page), "Undo all 3").click();
  await expect(titles(page, "next")).toHaveText([
    ...["Smooth the knob", "Wire the jack", "Read the pots"],
  ]);
  for (const id of [knob, jack, paint]) {
    expect(d.item(id).stage).toBe("To do");
    expect(d.item(id).suggestion).not.toBe("dismissed");
  }
  await expect(ticked(page)).toContainText("4 selected");
  for (const name of ["SY-5 Smooth the knob", "SY-6 Wire the jack"])
    await boxOf(page, name).uncheck();
  await boxOf(page, "SY-8 Paint the case in two colors").uncheck();

  // A check is never answered for several, and a choice that fits none of them says why.
  const status = await forAll(page, "Status");
  await expect(button(status, "Mark as done")).toHaveAttribute("aria-disabled", "true");
  await expect(status).toContainText("SY-3 is waiting for your review.");
  await button(status, "Mark as done").press("Enter");
  await expect(status).toBeVisible();
  expect(d.item(trim).stage).toBe("Review");
});

test("X ticks, Shift takes all between, and Escape takes the ticks off first (W6, B152)", async ({
  page,
}) => {
  const d = await desk();
  const { box, knob, jack, pots, squeak } = synth(d);
  await open(page, d);
  await openTune(page);
  await titles(page, "next").first().focus();
  await page.keyboard.press("x");
  await expect(boxOf(page, "SY-5 Smooth the knob")).toBeChecked();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(titles(page, "next").nth(2)).toBeFocused();
  await page.keyboard.press("Shift+X");
  await expect(ticked(page)).toContainText("3 selected");
  await page.keyboard.press("x");
  await expect(ticked(page)).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(ticked(page)).toHaveCount(0);
  await expect(heading(page)).toHaveText("Play a tune");
  await expect(titles(page, "next").nth(2)).toBeFocused();

  // An issue beside the page closes first, and the ticks are there still after the way back.
  await boxOf(page, "SY-5 Smooth the knob").check();
  await boxOf(page, "SY-7 Read the pots").click({ modifiers: ["Shift"] });
  await expect(ticked(page)).toContainText("3 selected");
  await issueRow(page, "Wire the jack").click();
  await expect(issue(page)).toBeVisible();
  await expect(ticked(page)).toContainText("3 selected");
  await page.screenshot({ path: "test-results/epic-ticked-beside-1280.png" });
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(ticked(page)).toContainText("3 selected");
  await goTo(page, "Inbox");
  await goTo(page, "Issues");
  await openTuneAgain(page);
  await expect(ticked(page)).toContainText("3 selected");

  // All of it goes by key. Why they are on hold is asked once.
  await button(ticked(page), "More").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const why = page.getByRole("dialog", { name: "Why are you putting 3 issues on hold?" });
  await why.getByRole("textbox", { name: "Reason" }).fill("Waiting for parts");
  await page.keyboard.press("Enter");
  for (const id of [knob, jack, pots])
    await expect.poll(() => d.item(id).hold).toBe("Waiting for parts");
  await expect(ticked(page)).toHaveCount(0);
  await button(bar(page), "Undo").click();
  for (const id of [knob, jack, pots]) await expect.poll(() => d.item(id).hold).toBeFalsy();
  await expect(ticked(page)).toContainText("3 selected");
  await page.keyboard.press("Escape");
  await expect(ticked(page)).toHaveCount(0);

  // What nobody has sorted can go to another epic with others, and no choice adds it to the backlog.
  await boxOf(page, "SY-11 The knob squeaks when it's cold").check();
  await boxOf(page, "SY-5 Smooth the knob").check();
  await expect(await forAll(page, "More")).not.toContainText("backlog");
  await page.keyboard.press("Escape");
  const epics = await forAll(page, "Move to epic");
  await expect(epics.getByRole("button")).toHaveText(["Print the case", "No epic"]);
  await button(epics, "Print the case").click();
  await expect(issueRow(page, "Smooth the knob")).toHaveCount(0);
  for (const id of [knob, squeak]) expect(d.item(id).parent).toBe(box);
  // The bar is gone with its last tick, and the focus is on the page.
  await expect(view(page).locator(":focus")).toHaveCount(1);
});
/** From the list of issues, where the tab still is. */
async function openTuneAgain(page: Page) {
  if (await heading(page).filter({ hasText: "Play a tune" }).count()) return;
  await button(card(page, "Play a tune"), "Play a tune").click();
}

test("an agent that takes one of the ticked issues changes what fits, and no tick (B141, B152)", async ({
  page,
}) => {
  const d = await desk();
  const { knob, jack } = synth(d);
  await open(page, d);
  await openTune(page);
  await boxOf(page, "SY-5 Smooth the knob").check();
  await boxOf(page, "SY-6 Wire the jack").check();
  const priority = await forAll(page, "Priority");
  const low = priority.getByRole("button", { name: /^Low/ });
  await expect(low).toHaveText("Low");
  const had = await placed(page);
  d.claim(knob, 0);
  await hears(page);
  await expect(issueRow(page, "Smooth the knob")).toContainText("In progress now");
  // The menu stays open, and says it of each choice.
  await expect(low).toContainText("1 of 2");
  expect(await placed(page)).toEqual(had);
  await expect(ticked(page)).toContainText("2 selected");
  await low.click();
  await expect(bar(page)).toContainText("SY-5 is with Builder.");
  expect(d.item(jack).priority).toBe("Low");
  await expect(ticked(page)).toContainText("1 selected");
  await expect(boxOf(page, "SY-5 Smooth the knob")).toBeChecked();
  await button(ticked(page), "Clear selection").click();
  await expect(ticked(page)).toHaveCount(0);
});

test("on a phone the bar has Status and More, and covers nothing (B152)", async ({ page }) => {
  const d = await desk();
  const { jack } = synth(d);
  await open(page, d, { width: 390, height: 800 });
  await openTune(page);
  await boxOf(page, "SY-5 Smooth the knob").check();
  await boxOf(page, "SY-6 Wire the jack").check();
  await expect(ticked(page).getByRole("button")).toHaveText(["Status", "More", ""]);
  await page.screenshot({ path: "test-results/epic-ticked-390.png" });
  // An open issue covers the bar with the rest of the page.
  await button(issueRow(page, "Wire the jack"), "Wire the jack").click();
  await expect(issue(page).getByRole("heading", { name: "Wire the jack" })).toBeFocused();
  await page.screenshot({ path: "test-results/epic-ticked-beside-390.png" });
  await page.keyboard.press("Escape");
  const more = await forAll(page, "More");
  await expect(more.getByRole("button")).toHaveText([
    ...["Priority…", "Assignee…", "Move to epic…", "Put on hold…", "Keep for later", "Won't do"],
  ]);
  // By key as well, there and back.
  await button(more, "Priority…").press("Enter");
  await expect(button(more, "Priority")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(more, "Priority…")).toBeFocused();
  await button(more, "Priority…").click();
  await page.screenshot({ path: "test-results/epic-ticked-more-390.png" });
  await button(more, "Low").click();
  await expect(issueRow(page, "Wire the jack").locator(".epic-priority")).toContainText("Low");
  expect(d.item(jack).priority).toBe("Low");
  // What was done is said above the bar, and the end of the page can be reached above both.
  await boxOf(page, "SY-6 Wire the jack").check();
  const [line, under] = [bar(page).locator(".answer"), ticked(page)];
  const top = async (at: Locator) => (await at.boundingBox())?.y ?? 0;
  const foot = async (at: Locator) => (await top(at)) + ((await at.boundingBox())?.height ?? 0);
  await expect(line).toBeVisible();
  expect(await foot(line)).toBeLessThanOrEqual(await top(under));
  expect(Math.round(await foot(under))).toBe(800);
  await part(page, "about").locator("summary").first().focus();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await foot(part(page, "about"))) <= (await top(line))).toBe(true);
  await page.screenshot({ path: "test-results/epic-ticked-end-390.png" });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

for (const width of [1280, 390])
  test(`an epic is closed and opened again from its page, in a window ${width} wide (W21, B152)`, async ({
    page,
  }) => {
    const d = await desk();
    const { tune, box, trim, filter, knob, jack, pots, paint, squeak } = synth(d);
    await open(page, d, { width, height: 900 });
    await openTune(page);
    const ask = page.getByRole("dialog", { name: "Close “Play a tune”" });
    // What an agent holds and what waits for a check comes first, each with the way there.
    await button(view(page), "Close epic").click();
    await expect(ask).toContainText("These have to be settled first.");
    await expect(ask.getByRole("listitem")).toHaveText([
      /SY-3 Trim the oscillator.*It's waiting for your review\./,
      /SY-4 Tune the filter.*It's with Builder\./,
    ]);
    await page.screenshot({ path: `test-results/epic-page-close-first-${width}.png` });
    await button(ask, /Tune the filter/).click();
    await expect(issue(page).getByRole("heading", { name: "Tune the filter" })).toBeFocused();
    await expect(heading(page)).toHaveText("Play a tune");
    await page.keyboard.press("Escape");
    d.act({ type: "release", id: filter }, 1);
    d.change(trim, { parent: null }, 1);
    await hears(page);

    // One choice for all that is open. What nobody has planned stays.
    await button(view(page), "Close epic").click();
    await expect(ask).toContainText("4 issues are still open.");
    await ask.getByRole("radio", { name: "Move to another epic" }).check();
    await ask.getByRole("combobox", { name: "The other epic" }).selectOption("Print the case");
    await page.screenshot({ path: `test-results/epic-page-close-${width}.png` });
    await button(ask, "Close epic").click();
    await expect(bar(page)).toContainText(
      "You closed “Play a tune”. The 4 open issues are in “Print the case” now.",
    );
    const again = button(view(page), "Reopen");
    await expect(again).toBeFocused();
    await expect(button(view(page), "Add an issue")).toHaveCount(0);
    await expect(titles(page, "next")).toHaveCount(0);
    await expect(titles(page, "needs")).toHaveText(["The knob squeaks when it's cold"]);
    expect(d.item(tune).stage).toBe("Done");
    for (const id of [filter, knob, jack, pots]) expect(d.item(id).parent).toBe(box);
    for (const id of [paint, squeak]) expect(d.item(id).parent).toBe(tune);
    await page.screenshot({ path: `test-results/epic-page-closed-${width}.png` });

    // Opened again it is where it was, and Undo brings back what went elsewhere.
    await again.click();
    await expect(bar(page)).toContainText("You reopened SY-1, under Now.");
    await expect(button(view(page), "Close epic")).toBeFocused();
    expect(d.item(tune)).toMatchObject({ stage: "To do", lane: "Now" });
    await button(bar(page), "Undo").last().click();
    await expect(again).toBeVisible();
    expect(await sideways(page)).toBe(0);
  });

test("an epic with everything done closes with one click, and Undo opens it again (B152)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, trim, filter, knob, jack, pots, paint } = synth(d);
  d.act({ type: "release", id: filter }, 1);
  for (const id of [trim, filter, knob, jack, pots, paint]) d.change(id, { parent: null }, 1);
  await open(page, d);
  await openTune(page);
  // A double click doesn't open it again.
  await button(view(page), "Close epic").dblclick();
  await expect(bar(page)).toContainText("You closed “Play a tune”.");
  await expect(button(view(page), "Reopen")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(d.item(tune).stage).toBe("Done");
  await button(bar(page), "Undo").last().click();
  await expect(button(view(page), "Close epic")).toBeVisible();
  expect(d.item(tune)).toMatchObject({ stage: "To do", lane: "Now" });
  // Its choice of when closes it as well.
  await choice(page, "Roadmap").selectOption("Done");
  await expect(button(view(page), "Reopen")).toBeVisible();
  await choice(page, "Roadmap").selectOption("Next");
  await expect(bar(page)).toContainText("You reopened SY-1, under Next.");
});
