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
  const paint = d.issue("Paint the case in two colors", { ...inTune, lane: "Later" });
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
    const going = "2 of 8 done, 2 waiting for you, Builder is working";
    await expect(card(page, "Play a tune")).toContainText("2 of 8 done, 2 waiting for you");
    await button(card(page, "Play a tune"), "Play a tune").click();
    await expect(heading(page)).toHaveText("Play a tune");
    await expect(heading(page)).toBeFocused();
    await expect(view(page).locator(".epic-line p")).toHaveText(going);
    await expect(view(page).getByRole("combobox", { name: "When", exact: true })).toHaveValue(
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
    await expect(issueRow(page, "Read the pots")).toContainText("Waiting for SY-6");
    await expect(issueRow(page, "Paint the case")).toContainText("Planned for later");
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
    if (width < 900) await button(issue(page), "Back to the epic").click();
    else await page.keyboard.press("Escape");
    await expect(issue(page)).toHaveCount(0);
    await expect(button(row, "Trim the oscillator")).toBeFocused();
    // What waits has one button, which leads to where it is answered and answers nothing itself.
    await button(row, `Check: SY-3 Trim the oscillator`).click();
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
  const found = view(page).getByRole("listbox", { name: "Issues that are there already" });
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
  await expect(found.getByRole("option")).toContainText("It's in this epic already.");
  await page.keyboard.press("Enter");
  await expect(view(page).locator(".epic-added")).toHaveText("SY-4 is in this epic already.");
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
  await expect(about.getByRole("region", { name: "What must be true" })).toContainText(
    "It plays in tune",
  );
  await expect(about.locator("summary")).toContainText(["About this epic", "Activity", "Details"]);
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
  d.issue("Smooth the lid", { parent: box });
  const color = d.issue("Pick a color", { parent: box, kind: "Epic", lane: "Next" });
  await open(page, d);
  await openPicture(page);
  await button(card(page, "Print the case"), "Print the case").click();
  await expect(view(page)).toContainText(
    "Agents leave these issues alone while the epic is under Later.",
  );
  await page.screenshot({ path: "test-results/epic-later-1280.png" });
  // Another epic in it has a page of its own, and this one is on the way back.
  await button(part(page, "inside"), "Pick a color").click();
  await expect(heading(page)).toHaveText("Pick a color");
  await expect(view(page)).toContainText("No issues");
  // One that won't be done says so, with the way to what became of it.
  d.act({ type: "dismiss", id: color }, 1);
  await hears(page);
  await expect(view(page)).toContainText("This epic isn't planned any more.");
  await button(view(page), "Open it").click();
  await expect(issue(page).getByRole("heading", { name: "Pick a color" })).toBeVisible();
  await page.keyboard.press("Escape");
  await button(view(page), "Back").click();
  await expect(heading(page)).toHaveText("Print the case");
  await view(page).getByRole("combobox", { name: "When", exact: true }).selectOption("Now");
  await expect(view(page)).not.toContainText("Agents leave these issues alone");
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
