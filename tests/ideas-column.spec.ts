import { expect, type Locator, type Page, test } from "@playwright/test";
import { desk, hears, leave, open, placed, sideways } from "./fixtures/idea-page";
import { goTo, ideaIn, issuesView, view } from "./fixtures/nav";

/* The ideas as the first column of the board (B153, ADR 0077). A stubbed desktop answers by the
   store's rules. Everything in it is made up. */
const button = (scope: Locator | Page, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const ideas = (page: Page) => view(page).getByRole("region", { name: /^Ideas/ });
const card = (page: Page, title: string) =>
  ideas(page)
    .getByRole("listitem")
    .filter({ has: button(page, title) });
const column = (page: Page, name: string) => view(page).getByRole("region", { name, exact: true });
/** The title of what is open in the panel. */
const title = (page: Page) => page.locator(".issue-panel").getByRole("heading", { level: 2 });
const titles = (page: Page) => ideas(page).locator(".pick").allTextContents();
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/ideas-column-${name}.png` });
async function openBoard(page: Page) {
  await goTo(page, "Issues");
  await issuesView(page, "Board");
}
const day = 24 * 60;
/** Work in a project, the owner's ideas, one a coordinator passed on and two nobody has sorted. */
async function start() {
  const d = await desk();
  const keep = (title: string, days: number) =>
    d.act(
      { type: "create", fields: { kind: "Issue", title }, suggest: "park", origin: "idea" },
      -days * day,
    );
  const glow = keep("Keys that glow", 20);
  const voice = d.idea("A second voice", "A deeper note.", { minutes: -9 * day });
  const strap = keep("Clip it to a guitar strap", 4);
  d.delegate();
  const sound = d.issue("Sound engine", { kind: "Epic", lane: "Now" });
  const tune = d.issue("Tune the filter by ear", { priority: "High" });
  d.issue("Play two notes at once");
  d.issue("Hold notes with the pedal", { stage: "Doing" });
  d.idea("Learn from the player", "", { minutes: -50 });
  d.idea("Print the score", "", { minutes: -40 });
  d.decide(voice, { outcome: "accept", under: sound, leave: true, note: "It fits." }, -20);
  return { d, sound, tune, glow, strap, voice };
}

test("ideas are the first column of the board, those that wait first, and agents' in a line (B153, W21)", async ({
  page,
}) => {
  const { d } = await start();
  await d.loose("A box for the stage");
  await open(page, d);
  await openBoard(page);
  await expect(
    view(page).locator(".issue-board").getByRole("heading", { level: 2 }).first(),
  ).toHaveText("Ideas 4");
  expect(await titles(page)).toEqual([
    "A second voice",
    "A box for the stage",
    "Clip it to a guitar strap",
    "Keys that glow",
  ]);
  await expect(card(page, "A second voice")).toContainText("Waiting for you");
  await expect(card(page, "A second voice")).toContainText("Builder's idea, 9 days ago");
  await expect(card(page, "Clip it to a guitar strap")).toContainText("Your idea, 4 days ago");
  await expect(card(page, "A box for the stage")).toContainText("No project yet");
  await expect(view(page).locator(".issues-size")).toHaveText("3 issues, 4 ideas");
  await shot(page, "1280");
  // What agents had and nobody has put to the owner is one line that unfolds.
  const line = button(ideas(page), "2 more from agents aren't sorted yet");
  await expect(button(ideas(page), "Print the score")).toHaveCount(0);
  await line.click();
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(button(ideas(page), "Print the score")).toBeVisible();
  await line.click();
  // What the owner looks for finds ideas too, also those of agents, and a key finds its idea.
  const find = view(page).getByRole("searchbox");
  await find.fill("score");
  await expect.poll(() => titles(page)).toEqual(["Print the score"]);
  await expect(view(page)).not.toContainText("the filters leave");
  await find.fill("sy-2");
  await expect.poll(() => titles(page)).toEqual(["A second voice"]);
  await find.fill("");
  // One that is open is marked, and it opens beside the board.
  await button(ideas(page), "A second voice").click();
  await expect(ideaIn(page)).toContainText("Work on this?");
  await expect(card(page, "A second voice")).toHaveAttribute("data-current", "true");
  await shot(page, "open");
  expect(await sideways(page)).toBe(0);
});

test("a drop on To do asks and saves nothing, the menu does the same, and no other status takes an idea (B153, W21)", async ({
  page,
}) => {
  const { d, glow } = await start();
  await open(page, d);
  await openBoard(page);
  await card(page, "Keys that glow").dragTo(column(page, "Doing"));
  await expect(page.locator(".issue-panel")).toHaveCount(0);
  await card(page, "Keys that glow").dragTo(column(page, "To do"));
  const step = ideaIn(page).getByRole("region", { name: "Work on this?" });
  await expect(step.getByRole("heading", { name: "Work on this?" })).toBeFocused();
  expect(d.sent).toEqual([]);
  await expect(card(page, "Keys that glow")).toHaveAttribute("data-current", "true");
  // From there Tab goes on to the first choice, and the yes is one write.
  await page.keyboard.press("Tab");
  await expect(step.getByLabel("Priority")).toBeFocused();
  await step.getByLabel("Priority").selectOption("High");
  await button(step, "Add to backlog").click();
  await expect(bar(page)).toContainText("You added SY-1 to the backlog.");
  expect(d.sent).toHaveLength(1);
  expect(d.item(glow)).toMatchObject({ priority: "High", suggestion: "accepted", stage: "To do" });
  // It stands where the backlog has it: with the same priority the oldest comes first.
  await expect(column(page, "To do").locator(".pick").first()).toHaveText("Keys that glow");
  await expect(view(page).locator(".issues-size")).toHaveText("4 issues, 2 ideas");
  await button(bar(page), "Undo").last().click();
  await expect(card(page, "Keys that glow")).toBeVisible();
  // By its menu, without a pointer. Escape closes the panel and gives the card back.
  await button(page, "Close").click();
  const menu = button(card(page, "Clip it to a guitar strap"), "Move Clip it to a guitar strap");
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(button(card(page, "Clip it to a guitar strap"), "Move to To do…")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(step.getByRole("heading", { name: "Work on this?" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
});

test("an issue nobody has started goes back to the ideas, by a drag or its menu, with Undo (B153)", async ({
  page,
}) => {
  const { d, tune, sound } = await start();
  const part = d.issue("Read the pedal", { parent: sound, priority: "Low" });
  await open(page, d);
  await openBoard(page);
  // What somebody has begun stays: nothing is left half done.
  await column(page, "Doing").getByRole("listitem").first().dragTo(ideas(page));
  expect(d.sent).toEqual([]);
  await expect(
    button(column(page, "Doing").getByRole("listitem").first(), "Move to Ideas"),
  ).toHaveCount(0);
  await column(page, "To do")
    .getByRole("listitem")
    .filter({ hasText: "Tune the filter by ear" })
    .dragTo(ideas(page));
  await expect(bar(page)).toContainText("You made SY-5 an idea.");
  await expect(card(page, "Tune the filter by ear")).toContainText("Your idea");
  expect(d.item(tune).suggestion).toBe("parked");
  await button(bar(page), "Undo").last().click();
  await expect(bar(page)).toContainText("Undone. SY-5 is back in To do.");
  // It's planned as it was, and never was a suggestion (B166).
  expect(d.item(tune)).toMatchObject({ priority: "High" });
  expect(d.item(tune).suggestion).toBeUndefined();
  await expect(card(page, "Tune the filter by ear")).toHaveCount(0);

  const low = column(page, "To do").getByRole("listitem").filter({ hasText: "Read the pedal" });
  await button(low, "Move Read the pedal").click();
  await button(low, "Move to Ideas").click();
  // The focus goes with it.
  await expect(button(card(page, "Read the pedal"), "Move Read the pedal")).toBeFocused();
  await button(bar(page), "Undo").last().click();
  await expect.poll(() => d.item(part)).toMatchObject({ parent: sound, priority: "Low" });
});

test("an idea is written down in the column, which folds to a strip and stays that way (B153)", async ({
  page,
}) => {
  const { d } = await start();
  d.other.p = { ...d.other.p, id: "radio" };
  await open(page, d);
  await openBoard(page);
  const plus = button(ideas(page), "Add an idea");
  await plus.click();
  const field = ideas(page).getByRole("textbox", { name: "Add an idea" });
  await expect(field).toBeFocused();
  await ideas(page).getByLabel("Project of the idea").selectOption({ label: "Synth" });
  await field.fill("Play it with a breath");
  await page.keyboard.press("Enter");
  await expect(card(page, "Play it with a breath")).toContainText("Your idea");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await shot(page, "add");
  await page.keyboard.press("Escape");
  await expect(plus).toBeFocused();
  await expect(field).toHaveCount(0);

  await button(ideas(page), "Fold the ideas to the side").click();
  const strip = button(ideas(page), "Show the ideas, 4, 1 waiting for you");
  await expect(strip).toBeFocused();
  await expect(card(page, "A second voice")).toBeHidden();
  await shot(page, "folded");
  await issuesView(page, "List");
  await issuesView(page, "Board");
  await expect(strip).toBeVisible();
  // It still takes an issue that goes back.
  await column(page, "To do")
    .getByRole("listitem")
    .filter({ hasText: "Play two notes at once" })
    .dragTo(ideas(page));
  await expect(button(ideas(page), "Show the ideas, 5, 1 waiting for you")).toBeVisible();
  await button(ideas(page), "Show the ideas, 5, 1 waiting for you").click();
  await expect(card(page, "Play two notes at once")).toBeVisible();
  await expect(button(ideas(page), "Fold the ideas to the side")).toBeFocused();
});

test("the column stands still while an agent writes and the owner reads (B153, W21)", async ({
  page,
}) => {
  const { d, tune, strap } = await start();
  const dark = d.idea("Hear it in the dark", "", { minutes: -60 });
  await open(page, d);
  await openBoard(page);
  await card(page, "Keys that glow").hover();
  const had = await placed(page);
  d.decide(dark, { outcome: "accept", leave: true, note: "Worth it" }, 1);
  d.claim(tune, 2);
  await hears(page);
  // It counts what is so now, and says of a card what became of it, in the place it had.
  await expect(ideas(page).getByRole("heading", { level: 2 })).toHaveText("Ideas 4");
  await expect(card(page, "Hear it in the dark")).toHaveCount(0);
  await expect(
    column(page, "To do").getByRole("listitem").filter({ hasText: "Tune the filter" }),
  ).toContainText("Builder");
  expect(await placed(page)).toEqual(had);
  // The owner planned one on another screen, and that shows at once.
  d.decide(strap, { outcome: "accept" }, 3, "");
  await hears(page);
  await expect(card(page, "Clip it to a guitar strap")).toHaveCount(0);
  await leave(page);
});

test("in a narrow window the ideas are one of the columns to choose (B153, W21)", async ({
  page,
}) => {
  const { d } = await start();
  await open(page, d, { width: 390, height: 844 });
  await openBoard(page);
  // An idea waits for the owner and no work does, so the board opens on the ideas.
  const nav = view(page).getByRole("navigation", { name: "Status to show" });
  await expect(button(nav, "Ideas 3")).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, "A second voice")).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await shot(page, "390");
  await chooseIn(card(page, "Keys that glow"));
  await expect(ideaIn(page).getByRole("heading", { name: "Work on this?" })).toBeFocused();
  expect(await sideways(page)).toBe(0);
  await button(page, "Back to the board").click();
  await button(nav, "To do 2").click();
  await expect(card(page, "A second voice")).toBeHidden();
  await expect(column(page, "To do")).toBeVisible();
});
/** Opens the step from the menu of a card. */
async function chooseIn(scope: Locator) {
  await scope
    .getByRole("button", { name: /^Move / })
    .first()
    .click();
  await button(scope, "Move to To do…").click();
}

/** Three of the owner's ideas that nobody has touched for more than a month, one of them in no project. */
async function old() {
  const made = await start();
  const { d } = made;
  const lies = (title: string, days: number) =>
    d.act(
      { type: "create", fields: { kind: "Issue", title }, suggest: "park", origin: "idea" },
      -days * day,
    );
  const echo = lies("Tape echo", 70);
  const breath = lies("Play it with a breath", 50);
  const box = await d.loose("A box for the stage");
  const at = new Date(Date.now() - 40 * day * 60_000).toISOString();
  d.entries = d.entries.map((e) => (e.requestId === box ? { ...e, at } : e));
  return { ...made, echo, breath, box };
}
test("ideas nobody has touched for a month are offered one by one, and Keep for later gives another (B153)", async ({
  page,
}) => {
  const { d, echo, breath } = await old();
  await open(page, d);
  await openBoard(page);
  await expect(ideas(page)).toContainText("3 untouched for a month. Look");
  await shot(page, "old");
  await button(ideas(page), "Look").click();
  // The one that lies longest comes first, at the question.
  const step = ideaIn(page).getByRole("region", { name: "Work on this?" });
  await expect(step.getByRole("heading", { name: "Work on this?" })).toBeFocused();
  await expect(title(page)).toHaveText("Tape echo");
  await expect(step).toContainText("Nobody has touched this since");
  await expect(step).toContainText("2 more after this one.");
  await shot(page, "old-step");
  await button(step, "Keep for later").click();
  await expect(bar(page)).toContainText("Hub brings it up again in a month.");
  expect(d.sent).toMatchObject([{ type: "triage", id: echo, outcome: "park" }]);
  // Taken back it lies there as long as before.
  await expect(ideas(page)).toContainText("2 untouched for a month.");
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText(/Undone\. SY-\d+ is still an idea\./);
  await expect(ideas(page)).toContainText("3 untouched for a month.");
  await page.keyboard.press("Escape");
  await button(ideas(page), "Look").click();
  await expect(title(page)).toHaveText("Tape echo");
  await button(step, "Keep for later").click();
  await expect(title(page)).toHaveText("Play it with a breath");
  await expect(step.getByRole("heading", { name: "Work on this?" })).toBeFocused();
  await expect(ideas(page)).toContainText("2 untouched for a month.");
  // Any answer goes on to the next, and can be taken back.
  await button(step, "Add to backlog").click();
  await expect(title(page)).toHaveText("A box for the stage");
  expect(d.item(breath).suggestion).toBe("accepted");
  await expect(button(bar(page), "Undo")).toBeVisible();
  await button(ideaIn(page), "Keep for later").click();
  await expect(bar(page)).toContainText("You kept “A box for the stage” for later.");
  await expect(ideas(page)).not.toContainText("untouched for a month");
  await expect(title(page)).toBeFocused();
  // One without a project has the same Undo.
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. “A box for the stage” is still an idea.");
  await expect(ideas(page)).toContainText("1 untouched for a month.");
  await page.keyboard.press("Escape");
  await button(ideas(page), "Look").click();
  await button(ideaIn(page), "Keep for later").click();
  await expect(ideas(page)).not.toContainText("untouched for a month");
  // It is remembered on this computer.
  await page.reload();
  await openBoard(page);
  await expect(card(page, "A box for the stage")).toBeVisible();
  await expect(ideas(page)).not.toContainText("untouched for a month");
});

test("the Inbox has one row for them that nothing counts, and closing the panel gives it back (B153, W22)", async ({
  page,
}) => {
  const { d } = await old();
  await open(page, d);
  await goTo(page, "Inbox");
  const inbox = page.locator(".page.ip");
  const count = await inbox.locator(".ip-title [role=status]").textContent();
  await inbox.locator("summary", { hasText: "Worth a look" }).click();
  const row = inbox.getByRole("button", { name: /3 ideas untouched for a month/ });
  await row.click();
  const pane = inbox.locator(".inbox-detail");
  await expect(pane.getByRole("heading", { level: 2 })).toHaveText("3 ideas untouched for a month");
  await expect(pane.getByRole("listitem")).toHaveCount(3);
  await shot(page, "old-inbox");
  // One of them, and then the others.
  await pane.getByRole("button", { name: /^Play it with a breath/ }).click();
  await expect(title(page)).toHaveText("Play it with a breath");
  await button(ideaIn(page), "Won't do").click();
  await expect(title(page)).toHaveText("A box for the stage");
  await page.keyboard.press("Escape");
  await expect(pane.getByRole("heading", { level: 2 })).toHaveText("2 ideas untouched for a month");
  await expect(inbox.locator(".ip-title [role=status]")).toHaveText(count ?? "");
  await button(pane, "Look at them one by one").click();
  await button(ideaIn(page), "Keep for later").click();
  await expect(title(page)).toHaveText("A box for the stage");
  // The last one gets a project first, and the panel goes on with it there.
  await ideaIn(page).getByRole("combobox", { name: "Project" }).selectOption("Synth");
  await button(ideaIn(page), "Add to backlog").click();
  await expect(bar(page)).toContainText(/You added SY-\d+ to the backlog\./);
  await expect(title(page)).toHaveText("A box for the stage");
  await expect(ideaIn(page).getByRole("region", { name: "Work on this?" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pane).toContainText("You've been through all of these.");
});

test("in a narrow window they are offered the same way (B153, W21)", async ({ page }) => {
  const { d } = await old();
  await open(page, d, { width: 390, height: 844 });
  await openBoard(page);
  await shot(page, "old-390");
  await button(ideas(page), "Look").click();
  await expect(title(page)).toHaveText("Tape echo");
  expect(await sideways(page)).toBe(0);
  await shot(page, "old-step-390");
  await button(page, "Back to the board").click();
  await expect(button(ideas(page), "Look")).toBeFocused();
  await goTo(page, "Inbox");
  await page.locator("summary", { hasText: "Worth a look" }).click();
  await page.getByRole("button", { name: /3 ideas untouched for a month/ }).click();
  await expect(button(page, "Look at them one by one")).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await shot(page, "old-inbox-390");
});
