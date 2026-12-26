import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, leave, open, placed, sideways } from "./fixtures/idea-page";
import {
  choose,
  command,
  details,
  expectStatus,
  goTo,
  issue,
  issuesView,
  markDone,
  move,
  moveButton,
  openProject,
  projectLinks,
  says,
  strip,
  sureDone,
  topBar,
  view,
} from "./fixtures/nav";

/* Issues as a list, a board and a backlog (W21, H33, B133). A stubbed desktop answers by the
   store's rules. Everything in it is made up. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const filter = (page: Page, name: "Type" | "Status" | "Assignee" | "Order") =>
  view(page).getByRole("combobox", { name, exact: true });
const words = (page: Page) => view(page).getByRole("searchbox", { name: "Find in issues" });
const own = (page: Page) => view(page).getByRole("checkbox", { name: "Show agent subtasks" });
const head = (page: Page) => view(page).locator(".issues-head");
const rows = (page: Page) => view(page).locator("[data-row]");
const row = (page: Page, title: string) =>
  view(page).locator("[data-row]", { has: page.getByRole("button", { name: title, exact: true }) });
/** The titles, in the order they stand. */
const titles = (page: Page) => view(page).locator("[data-row] .pick");
const column = (page: Page, name: string) => view(page).getByRole("region", { name, exact: true });
const cards = (page: Page, name: string) => column(page, name).locator(".pick");
const newer = (page: Page) => button(view(page), "Show new changes");
const asked = (page: Page) => view(page).locator(".issue-asked");

/** A synth in the making: issues of every kind, an agent at work, and what waits for the owner. */
function synth(d: IdeaDesk) {
  const sound = d.issue("Sound", { kind: "Epic" });
  const tune = d.issue("Tune the filter", { parent: sound, priority: "High" });
  const panel = d.issue("Draw the panel", { due: "2026-12-20" });
  const jack = d.issue("Wire the jack", { dependencies: [tune] });
  d.claim(tune, -9);
  const step = d.task(tune, "Read the datasheet", -8);
  const squeak = d.bug("The knob squeaks", "", { minutes: -50 });
  d.decide(squeak, { outcome: "accept" }, -49, "");
  const cable = d.bug("The cable is loose", "", { minutes: -48 });
  const echo = d.idea("Tape echo", "", { agent: "", minutes: -47 });
  d.decide(echo, { outcome: "park" }, -46, "");
  const sent = d.issue("Print the case");
  d.deliver(sent, -40);
  const done = d.issue("Order the knobs");
  d.change(done, { stage: "Done" }, -30);
  return { sound, tune, panel, jack, step, squeak, cable, echo, sent, done };
}
/** Opens Issues on one of its views. */
async function openIssues(page: Page, name: "List" | "Board" | "Backlog" = "List") {
  await goTo(page, "Issues");
  await issuesView(page, name);
}

test("the list shows tasks and bugs that aren't done, and filters narrow it down (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.other.issue("Hear stations at night");
  await open(page, d);
  await goTo(page, "Issues");
  // It opens as a list, and there is nothing to clear yet.
  await expect(button(view(page), "List")).toHaveAttribute("aria-pressed", "true");
  await expect(head(page)).toContainText("7 issues");
  await expect(button(view(page), "Clear filters")).toHaveCount(0);
  await expect(filter(page, "Type").locator("option")).toHaveText([
    ...["Tasks and bugs", "Tasks", "Bugs", "Epics", "Milestones", "Subtasks", "Ideas"],
    "All",
  ]);
  const panel = row(page, "Draw the panel");
  for (const said of ["SY-3", "To do", "Normal", "Unassigned", "Was due"])
    await expect(panel).toContainText(said);
  await expect(row(page, "Tune the filter")).toContainText("Builder");
  await expect(row(page, "Wire the jack")).toContainText("Blocked by SY-2");
  await expect(row(page, "Print the case")).toContainText("Waiting for you");
  // One that nobody has sorted yet says so in the words the filter has for it.
  const fresh = await filter(page, "Status").locator("option[value=triage]").innerText();
  await expect(row(page, "The cable is loose").locator(".issue-state")).toHaveText(fresh);
  await expect(row(page, "Order the knobs")).toHaveCount(0);

  await filter(page, "Type").selectOption({ label: "Bugs" });
  await expect(titles(page)).toHaveText(["The cable is loose", "The knob squeaks"]);
  await expect(head(page)).toContainText("2 bugs");
  await filter(page, "Type").selectOption({ label: "All" });
  await filter(page, "Status").selectOption({ label: "Done" });
  await expect(titles(page)).toHaveText(["Order the knobs"]);
  await button(view(page), "Clear filters").click();
  await expect(words(page)).toBeFocused();
  await expect(rows(page)).toHaveCount(7);
  await expect(button(view(page), "Clear filters")).toHaveCount(0);
  await filter(page, "Assignee").selectOption({ label: "Builder" });
  await expect(titles(page)).toHaveText(["Tune the filter", "Print the case"]);
  await words(page).fill("CASE the");
  await expect(titles(page)).toHaveText(["Print the case"]);
  await words(page).fill("nothing like it");
  await expect(view(page)).toContainText("No issue fits these filters.");

  // The filters and the view are as they were when the owner comes back, and the board has them too.
  await words(page).fill("");
  await issuesView(page, "Board");
  await expect(cards(page, "In progress")).toHaveText(["Tune the filter"]);
  await expect(cards(page, "To do")).toHaveCount(0);
  await goTo(page, "Projects");
  await goTo(page, "Issues");
  await expect(button(view(page), "Board")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page, "Assignee").locator("option:checked")).toHaveText("Builder");
});

test("the choice of projects narrows the list down, and the head says what it leaves out (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.other.issue("Hear stations at night");
  await open(page, d);
  await openIssues(page);
  await choose(page, "Synth");
  await expect(rows(page)).toHaveCount(6);
  await expect(head(page)).toContainText("1 more in another project");
  await issuesView(page, "Backlog");
  await expect(head(page)).toContainText("1 more in another project");
  await button(head(page), "Show all projects").click();
  await expect(titles(page).filter({ hasText: "Hear stations at night" })).toBeVisible();
  await expect(head(page)).not.toContainText("other project");
});

test("a row says which project it is of, once there are several (W21, B133)", async ({ page }) => {
  const d = await desk();
  synth(d);
  d.other.issue("Hear stations at night");
  await open(page, d, { width: 1280, height: 900 });
  await openIssues(page);
  const night = row(page, "Hear stations at night");
  const radio = night.locator(".issue-of");
  // A square in its color stands for it, with the name in words for who can't see that.
  await expect(radio.locator(".project-dot")).toBeVisible();
  await expect(radio).toHaveText("Radio");
  expect((await radio.boundingBox())?.width).toBeLessThan(20);
  // What lies under the pointer there says the name, and opens the issue as the rest of the row does.
  const at = await radio.locator(".project-dot").boundingBox();
  const [x, y] = [(at?.x ?? 0) + 4, (at?.y ?? 0) + 4];
  const tip = ([x = 0, y = 0]: number[]) =>
    document.elementFromPoint(x, y)?.closest("[title]")?.getAttribute("title");
  expect(await page.evaluate(tip, [x, y])).toBe("Radio");
  await page.mouse.click(x, y);
  await expect(issue(page).getByRole("heading", { name: "Hear stations at night" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(night, "Hear stations at night")).toBeFocused();
  // On a phone the name shows.
  await page.setViewportSize({ width: 360, height: 740 });
  expect((await radio.boundingBox())?.width).toBeGreaterThan(40);
  await choose(page, "Synth");
  await expect(rows(page).first()).toBeVisible();
  await expect(view(page).locator(".issue-list .issue-of")).toHaveCount(0);
});

test("words find what a description says, and the row says so (W21, B133)", async ({ page }) => {
  const d = await desk();
  synth(d);
  d.issue("Buy the wood", { description: "Walnut, for the **side panels**." });
  await open(page, d);
  await openIssues(page);
  await words(page).fill("panel");
  await expect(titles(page)).toHaveText(["Draw the panel", "Buy the wood"]);
  const found = (within: Locator) => within.getByText("Found in the description", { exact: true });
  await expect(found(row(page, "Buy the wood"))).toBeVisible();
  await expect(found(view(page))).toHaveCount(1);
  await issuesView(page, "Board");
  await expect(cards(page, "To do")).toHaveText(["Draw the panel", "Buy the wood"]);
  await expect(found(view(page))).toHaveCount(1);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
  [1200, 800],
  [1024, 768],
  [800, 900],
  [360, 740],
] as const)
  test(`no choice in the filters is cut at ${width} wide, with the panel or without (W21, B133)`, async ({
    page,
  }) => {
    const d = await desk();
    synth(d);
    await open(page, d, { width, height });
    await openIssues(page);
    const cut = () =>
      view(page)
        .locator(".issue-filters")
        .evaluate((of) => {
          const all = [...of.querySelectorAll<HTMLElement>("select, input")];
          const ends = document.querySelector(".issues-head")?.getBoundingClientRect().right ?? 0;
          const over = (e: HTMLElement) =>
            e.scrollWidth > e.clientWidth || e.getBoundingClientRect().right > ends;
          return all.filter((e) => e.offsetParent && over(e)).map((e) => e.ariaLabel);
        });
    const where = () =>
      rows(page).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().y));
    const turns = async (to: () => Promise<unknown>) => {
      await to();
      await expect(rows(page).first()).toBeVisible();
      const was = await where();
      expect(await cut()).toEqual([]);
      expect(await sideways(page)).toBe(0);
      const [title = ""] = await titles(page).allTextContents();
      await row(page, title).getByRole("button", { name: title }).click();
      await expect(issue(page)).toBeVisible();
      // Under 900 pixels it covers the page, and between there and 1200 it lies over it.
      if (width >= 1200) {
        expect(await cut()).toEqual([]);
        expect(await where()).toEqual(was);
        expect(await sideways(page)).toBe(0);
      }
      await page.keyboard.press("Escape");
      await expect(issue(page)).toHaveCount(0);
    };
    await turns(async () => {});
    await turns(() => filter(page, "Status").selectOption({ label: "Blocked" }));
    await turns(async () => {
      await filter(page, "Status").selectOption({ label: "Not done" });
      await filter(page, "Type").selectOption({ label: "All" });
      await filter(page, "Assignee").selectOption({ label: "Builder" });
      await own(page).check();
    });
  });

test("a number finds its issue, also when a filter hides it (B133)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openIssues(page);
  await words(page).fill("sy-3");
  await expect(titles(page)).toHaveText(["Draw the panel"]);
  const key = "SY-10";
  await words(page).fill(key);
  await expect(asked(page)).toContainText(`${key} is done, so the filters leave it out.`);
  await expect(rows(page)).toHaveCount(0);
  await button(asked(page), "Show it").click();
  await expect(titles(page)).toHaveText(["Order the knobs"]);
  await expect(issue(page).getByRole("heading", { name: "Order the knobs" })).toBeFocused();
  await expect(asked(page)).toHaveCount(0);
  await words(page).fill("SY-99");
  await expect(asked(page)).toHaveText(/^There's no issue SY-99\.\s*$/);

  await words(page).fill("SY-8");
  await expect(asked(page)).toContainText("SY-8 is an idea, so the filters leave it out.");

  // On the board it stands in the first column (B153).
  await page.keyboard.press("Escape");
  await issuesView(page, "Board");
  await words(page).fill("SY-8");
  await expect(rows(page)).toHaveCount(1);
  await expect(asked(page)).toHaveCount(0);
  await expect(row(page, "Tape echo")).toBeVisible();
});

test("a click on a head sorts the list, and another one turns it round (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openIssues(page);
  const by = (name: string) => view(page).getByRole("columnheader", { name, exact: true });
  await expect(by("Changed")).toHaveAttribute("aria-sort", "descending");
  await expect(titles(page).first()).toHaveText("Tune the filter");
  await button(by("Title"), "Title").click();
  await expect(by("Title")).toHaveAttribute("aria-sort", "ascending");
  await expect(by("Changed")).not.toHaveAttribute("aria-sort", /./);
  await expect(titles(page)).toHaveText([
    ...["Draw the panel", "Print the case", "The cable is loose", "The knob squeaks"],
    ...["Tune the filter", "Wire the jack"],
  ]);
  await button(by("Title"), "Title").click();
  await expect(by("Title")).toHaveAttribute("aria-sort", "descending");
  await expect(titles(page).first()).toHaveText("Wire the jack");
  await button(by("Priority"), "Priority").click();
  await expect(titles(page).first()).toHaveText("Tune the filter");
});

test("an agent's own issue stands under the owner's once its switch is on (H34, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openIssues(page);
  await expect(own(page)).not.toBeChecked();
  await expect(row(page, "Read the datasheet")).toHaveCount(0);
  await own(page).check();
  await expect(head(page)).toContainText("7 issues, 1 of them an agent subtask");
  const all = await titles(page).allTextContents();
  expect(all[all.indexOf("Tune the filter") + 1]).toBe("Read the datasheet");
  await expect(row(page, "Read the datasheet").getByText("Subtask by an agent")).toBeAttached();
  // The same switch holds on the board. The backlog has none of them.
  await issuesView(page, "Board");
  await expect(cards(page, "To do")).toContainText(["Read the datasheet"]);
  await issuesView(page, "Backlog");
  await expect(own(page)).toHaveCount(0);
  await expect(row(page, "Read the datasheet")).toHaveCount(0);
});

test("a click opens the panel beside the list, and no row leaves its place (W21, B127, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.issue("Write down how to tune the filter so that anybody can do it at home without help");
  await open(page, d, { width: 1440, height: 900 });
  await openIssues(page);
  const places = () =>
    rows(page).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().y));
  const was = await places();
  // Anywhere on the row opens it, not only its title.
  await row(page, "Draw the panel").click({ position: { x: 900, y: 12 } });
  await expect(issue(page).getByRole("heading", { name: "Draw the panel" })).toBeFocused();
  await expect(button(view(page), "Draw the panel")).toHaveAttribute("aria-current", "true");
  await expect(issue(page)).toHaveAttribute("data-beside", /.*/);
  expect(await places()).toEqual(was);
  expect(await sideways(page)).toBe(0);

  // Done in the panel, it stays where it is while the owner is there, with its new status.
  const order = await titles(page).allTextContents();
  await markDone(page);
  await expect(row(page, "Draw the panel").locator(".issue-state")).toHaveText("Done");
  await expect(titles(page)).toHaveText(order);
  await expect(head(page)).toContainText("6 issues");
  await expect(newer(page)).toBeHidden();
  // Escape closes the panel, with the focus on the row again. On the next visit the row is gone.
  await issue(page).getByRole("heading", { level: 2 }).focus();
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(button(view(page), "Draw the panel")).toBeFocused();
  await expect(titles(page)).toHaveText(order);
  await leave(page);
  await expect(row(page, "Draw the panel")).toHaveCount(0);
});

for (const name of ["List", "Board", "Backlog"] as const)
  test(`nothing moves on the ${name.toLowerCase()} while the owner reads, and a button shows what is new (W21, B133)`, async ({
    page,
  }) => {
    const d = await desk();
    const { jack } = synth(d);
    d.issue("Buy screws");
    await open(page, d);
    await openIssues(page, name);
    await row(page, "Wire the jack").hover();
    await expect(newer(page)).toBeHidden();
    const was = await placed(page);
    const fields = { kind: "Issue", title: "Cut the holes", lane: "Now" };
    d.act({ type: "create", fields } as never, 2, "Coordinator");
    const rename = { kind: "Issue", title: "Wire the audio jack", lane: "Now", priority: "High" };
    d.act({ type: "edit", id: jack, fields: rename } as never, 3, "Coordinator");
    await hears(page);
    await expect(newer(page)).toBeVisible();
    // It has its new name at once, in its place.
    await expect(row(page, "Wire the audio jack")).toBeVisible();
    await expect(row(page, "Cut the holes")).toHaveCount(0);
    expect(await placed(page)).toEqual(was);
    await newer(page).click();
    await expect(row(page, "Cut the holes")).toBeVisible();
    await expect(newer(page)).toBeHidden();
    await expect(button(view(page), name)).toBeFocused();

    // Once they leave, it is all there by itself.
    await row(page, "Cut the holes").hover();
    // The backlog has it among the few that show by its priority.
    const more = { ...fields, title: "Sand the edges", priority: "High" };
    d.act({ type: "create", fields: more } as never, 4, "Scout");
    await hears(page);
    await expect(row(page, "Sand the edges")).toHaveCount(0);
    await leave(page);
    await expect(row(page, "Sand the edges")).toBeVisible();
  });

test("j and k go through the rows, Enter opens one and Escape goes back to it (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  for (const name of ["List", "Backlog"] as const) {
    await openIssues(page, name);
    const all = await titles(page).allTextContents();
    await page.keyboard.press("j");
    await expect(titles(page).nth(0)).toBeFocused();
    await page.keyboard.press("j");
    await expect(titles(page).nth(1)).toBeFocused();
    await page.keyboard.press("k");
    await expect(titles(page).nth(0)).toBeFocused();
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    await expect(issue(page).getByRole("heading", { name: all[1] ?? "?" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(titles(page).nth(1)).toBeFocused();
  }
  // In a field they are letters.
  await issuesView(page, "List");
  await words(page).pressSequentially("jack");
  await expect(words(page)).toHaveValue("jack");
});

test("a card goes to another status by dragging it or by its menu, with Undo (H33, B133)", async ({
  page,
}) => {
  const d = await desk();
  const { panel } = synth(d);
  await open(page, d);
  await openIssues(page, "Board");
  await expect(cards(page, "Done")).toHaveText(["Order the knobs"]);
  const card = row(page, "Draw the panel");
  for (const said of ["SY-3", "Was due"]) await expect(card).toContainText(said);
  await expect(row(page, "Tune the filter")).toContainText("Builder");

  await card.dragTo(column(page, "In progress"));
  await expect(cards(page, "In progress")).toContainText(["Draw the panel"]);
  await expect(bar(page)).toContainText("Moved SY-3 to In progress.");
  expect(d.item(panel).stage).toBe("Doing");
  expect(d.sent.at(-1)).toMatchObject({ type: "edit", id: panel, fields: { stage: "Doing" } });
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. SY-3 is back in To do.");
  await expect(cards(page, "To do")).toContainText(["Draw the panel"]);
  expect(d.item(panel).stage).toBe("To do");

  // By keyboard, with the focus on the same card after it, wherever that stands then.
  await button(card, "Move Draw the panel").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(button(card, "Start it myself")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cards(page, "In progress")).toContainText(["Draw the panel"]);
  await expect(button(card, "Move Draw the panel")).toBeFocused();
  expect(d.item(panel).stage).toBe("Doing");
});

test("nothing is approved by a drag, and no work is taken from an agent (H33, B133)", async ({
  page,
}) => {
  const d = await desk();
  const { sent, tune, jack } = synth(d);
  await open(page, d);
  await openIssues(page, "Board");
  const writes = d.sent.length;
  // What waits for the owner's check opens that.
  await row(page, "Print the case").dragTo(column(page, "Done"));
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(
    view(page)
      .getByRole("heading", { name: /Print the case/ })
      .first(),
  ).toBeVisible();
  expect(d.sent).toHaveLength(writes);
  expect(d.item(sent).stage).toBe("Review");

  await goTo(page, "Issues");
  // What an agent has stays with it, and the bar says why and opens it.
  await row(page, "Tune the filter").dragTo(column(page, "To do"));
  await expect(bar(page)).toContainText(
    "Nothing was saved, because Builder is working on SY-2 right now. Wait until Builder is done, or open SY-2 and take over first.",
  );
  await expect(button(bar(page), "Open SY-2")).toBeVisible();
  await expect(cards(page, "In progress")).toHaveText(["Tune the filter"]);
  expect(d.item(tune)).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
  // Neither can one start that waits for another.
  await row(page, "Wire the jack").dragTo(column(page, "In progress"));
  await expect(button(bar(page), "Open SY-4")).toBeVisible();
  await expect(cards(page, "To do")).toContainText(["Wire the jack"]);
  expect(d.item(jack).stage).toBe("To do");
});

/** The Inbox with the check of one issue open. */
async function expectCheck(page: Page, title: string) {
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(view(page).getByRole("heading", { name: title }).first()).toBeVisible();
}

/** Opens the issue, whose panel answers what waits and has no way around that (PH-96). */
async function expectNoMove(page: Page, title: string) {
  await button(view(page), title).click();
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
  await expect(moveButton(page)).toHaveCount(0);
}
/** The panel of the issue, with what it waits for at the top and the keys on the first answer (B181). */
async function expectAnswers(page: Page, title: string, answer: string) {
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
  await expect(button(strip(issue(page)), answer)).toBeFocused();
}

test("what waits for a review opens it, wherever it is dropped, and its panel offers no other move (H33, B133, PH-96)", async ({
  page,
}) => {
  const d = await desk();
  d.connect();
  const mine = d.issue("Print the case");
  d.deliver(mine, -40);
  d.delegate(-35);
  const theirs = d.issue("Tune the filter");
  d.deliver(theirs, -30);
  await open(page, d, { width: 1440, height: 900 });
  const writes = d.sent.length;
  for (const title of ["Print the case", "Tune the filter"])
    for (const to of ["To do", "In progress", "Done"]) {
      await openIssues(page, "Board");
      await row(page, title).dragTo(column(page, to));
      await expectCheck(page, title);
    }
  for (const title of ["Print the case", "Tune the filter"]) {
    await openIssues(page, "List");
    await expectNoMove(page, title);
  }
  // A coordinator has that one, and the owner can take it over.
  await button(strip(issue(page)), "Review it myself").click();
  await expectAnswers(page, "Tune the filter", "Approve and close");
  expect(d.sent).toHaveLength(writes);
  expect([mine, theirs].map((id) => d.item(id).stage)).toEqual(["Review", "Review"]);

  // The answers are there. What the owner accepts for a coordinator is theirs, by its request.
  await button(strip(issue(page)), "Approve and close").click();
  await page.clock.runFor(6_000);
  await expect.poll(() => d.item(theirs).stage).toBe("Done");
  expect(d.p.history.at(-1)).toMatchObject({
    actor: "Owner",
    work: { type: "close", resolve: [{ outcome: "approved" }] },
  });
});

test("a plan or a question on a card opens instead of the move, and a step an agent has stops it (H33, B133, B152)", async ({
  page,
}) => {
  const d = await desk();
  const [knob, panel, box] = [
    d.issue("Smooth the knob"),
    d.issue("Draw the panel"),
    d.issue("Print the case"),
  ];
  d.ask(panel, "Which font?", -30);
  const step = d.issue("Sand the case", { kind: "Subtask", parent: box });
  d.claim(step, -10);
  d.handsOn();
  d.plan(knob, "Sand it first", "It's rough.");
  await open(page, d, { width: 1440, height: 900 });
  await openIssues(page, "Board");
  const writes = d.sent.length;
  await expect(row(page, "Smooth the knob")).toContainText("Waiting for you to read a plan");
  await expect(row(page, "Draw the panel")).toContainText("Waiting for your answer");
  await page.screenshot({ path: "test-results/board-plan-waits.png" });
  // Neither the board nor the panel ends what waits for the owner.
  for (const [title, asks] of [
    ["Smooth the knob", "Approve and start"],
    ["Draw the panel", "Answer"],
  ] as const) {
    await row(page, title).dragTo(column(page, "Done"));
    await expectCheck(page, title);
    await openIssues(page, "Board");
    await expectNoMove(page, title);
    if (asks === "Answer") await expect(issue(page).getByRole("radio").first()).toBeVisible();
    else await expect(button(strip(issue(page)), asks)).toBeVisible();
    await openIssues(page, "Board");
  }
  // The one above a step that an agent has stays, and both say what comes first and lead there.
  await row(page, "Print the case").dragTo(column(page, "Done"));
  await expect(bar(page)).toContainText(
    "SY-3 has SY-4 in it, which is with Builder, so SY-3 stays in To do.",
  );
  await button(view(page), "Print the case").click();
  await moveButton(page).click();
  const done = button(strip(issue(page)), "Mark as done");
  await expect(done).toHaveAccessibleDescription("It has SY-4 in it, which is with Builder.");
  await done.press("Enter");
  await expect(done).toBeVisible();
  await expectStatus(page, "To do");
  await page.screenshot({ path: "test-results/panel-step-first.png" });
  await button(bar(page), "Open SY-4").click();
  await expect(issue(page).getByRole("heading", { name: "Sand the case" })).toBeVisible();
  expect(d.sent).toHaveLength(writes);
  expect([knob, panel, box].map((id) => d.item(id).stage)).toEqual(["To do", "To do", "To do"]);
});

test("what an agent put in Review by hand opens its check, and what the owner put there moves (H33, B133)", async ({
  page,
}) => {
  const d = await desk();
  const theirs = d.issue("Tune the filter");
  d.claim(theirs, -30);
  d.change(theirs, { stage: "Review" }, -20, "Builder");
  const mine = d.issue("Print the case");
  d.change(mine, { stage: "Review" }, -10);
  await open(page, d, { width: 1440, height: 900 });
  await openIssues(page, "Board");
  const writes = d.sent.length;
  await row(page, "Tune the filter").dragTo(column(page, "Done"));
  await expectCheck(page, "Tune the filter");
  expect(d.sent).toHaveLength(writes);

  await openIssues(page, "Board");
  await row(page, "Print the case").dragTo(column(page, "Done"));
  await sureDone(page);
  await expect(cards(page, "Done")).toHaveText(["Print the case"]);
  await expect(bar(page)).toContainText("You closed SY-2.");
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. SY-2 is back in Review.");
  await expect(cards(page, "Review")).toContainText(["Print the case"]);
  await button(view(page), "Print the case").click();
  for (const [does, to] of [
    ["Move back to To do", "To do"],
    ["Start it myself", "Doing"],
    ["Move to Review", "Review"],
    ["Mark as done", "Done"],
  ] as const) {
    await move(page, does);
    if (to === "Done") await sureDone(page);
    await expect(cards(page, to === "Doing" ? "In progress" : to)).toContainText([
      "Print the case",
    ]);
    await expect.poll(() => d.item(mine).stage).toBe(to);
  }
});

test("a check under a hold opens in the panel (B70, B133)", async ({ page }) => {
  const d = await desk();
  const id = d.issue("Print the case");
  d.deliver(id, -40);
  d.act({ type: "hold", id, reason: "The parts are late" }, -30);
  await open(page, d, { width: 1440, height: 900 });
  await openIssues(page, "Board");
  const writes = d.sent.length;
  await row(page, "Print the case").dragTo(column(page, "In progress"));
  // It stands on hold, which comes before the check (B181).
  const lift = button(strip(issue(page)), "Take off hold");
  await expect(issue(page).getByRole("heading", { name: "Print the case" })).toBeVisible();
  await expect(says(issue(page))).toContainText("on hold");
  await expect(button(issue(page), "Approve and close")).toHaveCount(0);
  // It does so again while the panel is there, which offers no other status either.
  await details(issue(page));
  await expect(lift).not.toBeFocused();
  // The panel covers most of the board, so the window is wider here.
  await page.setViewportSize({ width: 1920, height: 900 });
  await row(page, "Print the case").dragTo(column(page, "To do"), {
    sourcePosition: { x: 8, y: 60 },
  });
  await expect(lift).toBeVisible();
  await expect(moveButton(page)).toHaveCount(0);
  await expectStatus(page, "Review");
  expect(d.sent).toHaveLength(writes);
});

test("what can't be put back as it was asks first, and offers no Undo (H33, B133)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const { id } = d.closed("Label the jack", -30);
  const plain = d.issue("Order the knobs");
  d.change(plain, { stage: "Done" }, -20);
  await open(page, d);
  await openIssues(page, "Board");
  const asks = page.getByRole("alertdialog", {
    name: "Coordinator closed this, and you haven't looked at it yet. Reopen it?",
  });
  const writes = d.sent.length;
  await row(page, "Label the jack").dragTo(column(page, "In progress"));
  await expect(asks).toBeVisible();
  await expect(cards(page, "Done")).toContainText(["Label the jack"]);
  await expect(button(asks, "Keep closed")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(asks).toHaveCount(0);
  expect(d.sent).toHaveLength(writes);

  // By its menu the focus comes back to it, also after Escape.
  const menu = button(row(page, "Label the jack"), "Move Label the jack");
  await menu.click();
  await button(row(page, "Label the jack"), "Reopen").click();
  await expect(asks).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(asks).toHaveCount(0);
  await expect(menu).toBeFocused();
  expect(d.sent).toHaveLength(writes);
  await menu.click();
  await button(row(page, "Label the jack"), "Reopen").click();
  await button(asks, "Reopen").click();
  await expect(cards(page, "To do")).toHaveText(["Label the jack"]);
  await expect(menu).toBeFocused();
  await expect(bar(page)).toContainText(/Moved SY-\d+ to To do\./);
  await expect(button(bar(page), "Undo")).toHaveCount(0);
  expect(d.item(id).stage).toBe("To do");

  // What the owner closed themselves goes back, also out of Review.
  await row(page, "Order the knobs").dragTo(column(page, "Review"));
  await expect(cards(page, "Review")).toHaveText(["Order the knobs"]);
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText(/Undone\. SY-\d+ is back in Done\./);
  await expect(cards(page, "Done")).toHaveText(["Order the knobs"]);
  expect(d.item(plain).stage).toBe("Done");
});

test("a card that someone has dropped meanwhile goes, and the bar says so (B133)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const fields = { kind: "Issue", title: "Draw the panel", lane: "Now" };
  const id = d.act({ type: "create", fields } as never, -100, "Coordinator");
  d.issue("Wire the jack");
  await open(page, d);
  await openIssues(page, "Board");
  await row(page, "Draw the panel").hover();
  d.act({ type: "dismiss", id }, 1, "Coordinator");
  await hears(page);
  await row(page, "Draw the panel").dragTo(column(page, "In progress"));
  await expect(bar(page)).toContainText("It was just decided that SY-1 won't be done.");
  await expect(row(page, "Draw the panel")).toHaveCount(0);
});

test("the board counts what it has no card for, and leads to the list of it (B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  // Done long ago.
  const long = -20 * 24 * 60;
  const fields = { kind: "Issue", title: "Buy the wood" };
  const wood = d.act({ type: "create", fields } as never, long);
  d.change(wood, { stage: "Done" }, long + 5);
  await open(page, d);
  await openIssues(page, "Board");
  await expect(cards(page, "Done")).toHaveText(["Order the knobs"]);
  await expect(column(page, "Done")).toContainText("1 more was done over 7 days ago.");
  await button(column(page, "Done"), "Show all done").click();
  await expect(button(view(page), "List")).toHaveAttribute("aria-pressed", "true");
  await expect(titles(page)).toHaveText(["Order the knobs", "Buy the wood"]);
  await expect(titles(page).first()).toBeFocused();
  await issuesView(page, "Board");
  await expect(column(page, "To do")).toContainText("1 new bug");
  await button(column(page, "To do"), "Show in list").click();
  await expect(titles(page)).toHaveText(["The cable is loose"]);
  await expect(titles(page).first()).toBeFocused();
  // It counts what the words leave, as the list does.
  await issuesView(page, "Board");
  await button(view(page), "Clear filters").click();
  await words(page).fill("cable");
  await expect(column(page, "To do")).toContainText("1 new bug");
  await words(page).fill("jack");
  await expect(cards(page, "To do")).toHaveText(["Wire the jack"]);
  await expect(column(page, "To do")).not.toContainText("new bug");
});

test("words say when a filter hides an issue that has them, and show it (B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openIssues(page);
  await words(page).fill("knobs");
  await expect(asked(page)).toContainText(
    "1 issue has this word, but the filters leave it out. Show it",
  );
  await expect(rows(page)).toHaveCount(0);
  await button(asked(page), "Show it").click();
  await expect(titles(page)).toHaveText(["Order the knobs"]);
  await expect(titles(page).first()).toBeFocused();
  await expect(words(page)).toHaveValue("knobs");
  await expect(asked(page)).toHaveCount(0);
  await expect(filter(page, "Status")).toHaveValue("any");
  await expect(filter(page, "Type")).toHaveValue("work");

  // Beside what fits. On the board an idea has a card (B153), so nothing is hidden there.
  await button(view(page), "Clear filters").click();
  await words(page).fill("the");
  await expect(asked(page)).toContainText(
    /^\d+ more have this word, but the filters leave them out\. Show them$/,
  );
  await words(page).fill("");
  await issuesView(page, "Board");
  await words(page).fill("echo");
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Tape echo")).toBeVisible();
  await expect(asked(page)).toHaveCount(0);
  await issuesView(page, "List");
  await button(asked(page), "Show it").click();
  await expect(titles(page)).toHaveText(["Tape echo"]);

  // A number alone finds the issue that has it, with none of the others in the way.
  await button(view(page), "Clear filters").click();
  await words(page).fill("3");
  await expect(titles(page)).toHaveText(["Draw the panel"]);
});

test("the link on a project's page opens the issues that it counts (B133)", async ({ page }) => {
  const d = await desk();
  synth(d);
  d.other.issue("Hear stations at night");
  await open(page, d);
  await openIssues(page);
  await filter(page, "Status").selectOption({ label: "Done" });
  await words(page).fill("knobs");
  await openProject(page);
  const link = projectLinks(page).getByRole("link", { name: /^Issues/ });
  await expect(link).toHaveText("Issues (6 open)");
  await link.click();
  await expect(head(page).locator(".issues-size")).toHaveText("6 issues");
  await expect(rows(page)).toHaveCount(6);
});

test("a row and a card say when an issue is due, unless it says something else (B133)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Draw the panel", { due: "2026-12-26" });
  d.issue("Write the manual", { due: "2027-02-01" });
  d.issue("Print the case", { due: "2026-12-20" });
  const jack = d.issue("Wire the jack", { due: "2026-12-26" });
  d.act({ type: "hold", id: jack, reason: "The parts are late" }, -5);
  await open(page, d);
  await goTo(page, "Issues");
  for (const name of ["List", "Board", "Backlog"] as const) {
    await issuesView(page, name);
    const due = row(page, "Draw the panel").getByText(/^Due December 26$/);
    await expect(due, name).toBeVisible();
    await expect(due).not.toHaveAttribute("data-tone", "wait");
    await expect(row(page, "Write the manual").getByText("Due February 1, 2027")).toBeVisible();
    const late = row(page, "Print the case").getByText("Was due December 20");
    await expect(late, name).toHaveAttribute("data-tone", "late");
    await expect(row(page, "Wire the jack"), name).toContainText("On hold");
    await expect(row(page, "Wire the jack"), name).not.toContainText("Due");
  }
});

test("the focus goes to the first row that comes with more of them (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  for (let n = 1; n < 130; n++) d.issue(`Part ${n}`);
  d.other.issue("Hear stations at night");
  await open(page, d);
  await openIssues(page);
  await button(view(page), "Show 30 more").press("Enter");
  await expect(rows(page)).toHaveCount(130);
  await expect(titles(page).nth(100)).toBeFocused();
  await issuesView(page, "Board");
  await button(view(page), "Show 50 more").press("Enter");
  await expect(cards(page, "To do").nth(50)).toBeFocused();
  await issuesView(page, "Backlog");
  await button(view(page), "Show all 129").press("Enter");
  await expect(column(page, "Synth").locator("ol .pick").nth(5)).toBeFocused();
});

for (const name of ["List", "Board", "Backlog"] as const)
  test(`the page stays where it is when something above the ${name.toLowerCase()} gets the focus (W21, B133)`, async ({
    page,
  }) => {
    const d = await desk();
    for (let n = 1; n < 100; n++) d.issue(`Part ${n} of the machine`);
    await open(page, d, { width: 1440, height: 800 });
    await openIssues(page, name);
    if (name === "Backlog") await button(view(page), "Show all 99").click();
    const from = 1200;
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    const focus = async (what: Locator) => {
      await page.evaluate((to) => window.scrollTo(0, to), from);
      await what.evaluate((el: HTMLElement) => el.focus());
      await expect(what).toBeFocused();
      return y();
    };
    const above = [
      button(view(page), "Epics"),
      topBar(page).getByRole("button", { name: "All projects" }),
      topBar(page).getByRole("button", { name: "New issue" }),
      ...(name === "Backlog" ? [] : [words(page), filter(page, "Assignee")]),
      ...(name === "List" ? [button(view(page), "Title")] : []),
    ];
    for (const one of above) expect(await focus(one)).toBe(from);
    if (name !== "Backlog") {
      // What is typed moves nothing either while the same rows have it.
      await focus(words(page));
      await page.keyboard.press("m");
      await expect(button(view(page), "Clear filters")).toBeVisible();
      expect(await y()).toBe(from);
      await words(page).fill("");
    }
    // What is in the page itself still comes out from below what stands above it.
    const first = titles(page).nth(2);
    await focus(first);
    const over = page.locator(name === "List" ? ".issue-list thead th" : ".issues-head").first();
    const [head, box] = [await over.boundingBox(), await first.boundingBox()];
    expect(box?.y).toBeGreaterThanOrEqual((head?.y ?? 0) + (head?.height ?? 0));
  });

test("on a phone the filters come out from behind the bar when they get the focus (W21, B125, B133)", async ({
  page,
}) => {
  const d = await desk();
  for (let n = 1; n < 60; n++) d.issue(`Part ${n}`);
  await open(page, d, { width: 360, height: 740 });
  await openIssues(page);
  for (const one of [button(view(page), "Epics"), words(page)]) {
    // It stands right behind the bar.
    await one.evaluate((el: HTMLElement) => {
      window.scrollBy(0, el.getBoundingClientRect().top - 40);
      el.focus();
    });
    const [bar, box] = [await topBar(page).boundingBox(), await one.boundingBox()];
    expect(box?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
  }
});

test("a row that is moved below what shows stays in sight (B133)", async ({ page }) => {
  const d = await desk();
  for (let n = 1; n < 80; n++) d.issue(`Part ${n}`, { priority: "High" });
  d.other.issue("Hear stations at night");
  await open(page, d);
  await openIssues(page, "Backlog");
  const order = column(page, "Synth").locator("ol .pick");
  await expect(order).toHaveCount(5);
  // The fifth goes on, one press after the other.
  await button(view(page), "Move Part 5 down").focus();
  await page.keyboard.press("Enter");
  await expect(order).toHaveText(["Part 1", "Part 2", "Part 3", "Part 4", "Part 6", "Part 5"]);
  await expect(button(view(page), "Move Part 5 down")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(order).toHaveCount(7);
  await expect(button(view(page), "Move Part 5 down")).toBeFocused();
  await expect(row(page, "Part 5")).toBeInViewport();
});

test("what waits for an epic under Later is folded away, and says once that the order changed (B153)", async ({
  page,
}) => {
  const d = await desk();
  const print = d.issue("Print the case", { kind: "Epic", lane: "Later" });
  const lid = d.issue("Draw the lid", { parent: print });
  d.issue("Pick a colour", { parent: print, priority: "High" });
  d.issue("Solder the board");
  d.issue("Sew a strap", { lane: "Later" });
  await open(page, d);
  await openIssues(page, "Backlog");
  await choose(page, "Synth");
  const order = view(page).locator("ol .pick");
  await expect(order).toHaveText(["Solder the board", "Sew a strap"]);
  const told = view(page).locator(".issue-told");
  await expect(told).toContainText("and the issue you had under Later is in it too.");
  const fold = view(page).locator("details", { hasText: "2 wait for epics under Later" });
  await fold.locator("summary").click();
  await expect(fold.locator(".pick")).toHaveText(["Pick a colour", "Draw the lid"]);
  await expect(row(page, "Draw the lid").locator(".issue-epic")).toHaveText("Print the case");
  await page.screenshot({ path: "test-results/backlog-later.png" });
  // Once the epic is under Next they come in, by priority, and what the owner reads stays put.
  await row(page, "Draw the lid").locator(".pick").click();
  await expect(issue(page)).toBeVisible();
  const { kind, title } = d.item(print);
  d.act({ type: "edit", id: print, fields: { kind, title, lane: "Next" } } as never, 1, "Lead");
  await hears(page);
  await expect(row(page, "Draw the lid")).toContainText("In the backlog now");
  await expect(order).toHaveCount(2);
  await button(told, "Got it").click();
  await expect(told).toHaveCount(0);
  await page.reload();
  await openIssues(page, "Backlog");
  await choose(page, "Synth");
  await expect(order).toHaveText([
    "Pick a colour",
    "Draw the lid",
    "Solder the board",
    "Sew a strap",
  ]);
  await expect(told).toHaveCount(0);
  expect(d.item(lid).lane).toBe("Now");
});

test("ideas that belong to no project are counted below the list, and lead to the board (B65, B133, B153)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await d.loose("A drum machine");
  await open(page, d);
  await openIssues(page);
  const loose = view(page).locator(".issue-loose");
  await expect(rows(page).first()).toBeVisible();
  await expect(loose).toHaveCount(0);
  await filter(page, "Type").selectOption({ label: "Ideas" });
  await expect(titles(page)).toHaveText(["Tape echo"]);
  await expect(loose).toContainText("1 idea has no project yet.");
  // With a project chosen the question is about that one, and the board has a column for them.
  await choose(page, "Synth");
  await expect(loose).toHaveCount(0);
  await topBar(page).getByRole("button", { name: "Remove Synth" }).click();
  await issuesView(page, "Board");
  await expect(loose).toHaveCount(0);
  await issuesView(page, "List");
  await button(loose, "Show on board").click();
  await expect(button(view(page), "Board")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "A drum machine")).toContainText("No project yet");
});

test("the backlog has what agents take next, in their order, and the owner changes it (W17, W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  const { jack, panel, squeak } = synth(d);
  await open(page, d);
  await openIssues(page, "Backlog");
  await choose(page, "Synth");
  await expect(head(page)).toContainText(
    "Agents start with the first one that's ready. Drag an issue to change the order, or use the arrows.",
  );
  const first = ["Draw the panel", "Wire the jack", "The knob squeaks"];
  const order = () => view(page).locator("ol .pick");
  await expect(order()).toHaveText(first);
  await expect(row(page, "Wire the jack")).toContainText("Blocked by SY-2");

  // By its arrows, with the focus on the same row after it.
  await expect(button(view(page), "Move Draw the panel up")).toBeDisabled();
  await button(view(page), "Move The knob squeaks up").focus();
  await page.keyboard.press("Enter");
  await expect(order()).toHaveText(["Draw the panel", "The knob squeaks", "Wire the jack"]);
  await expect(button(view(page), "Move The knob squeaks up")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(order()).toHaveText(["The knob squeaks", "Draw the panel", "Wire the jack"]);
  // At the top there is no way up, so the focus takes the other arrow.
  await expect(button(view(page), "Move The knob squeaks down")).toBeFocused();
  await expect(view(page).getByRole("status").filter({ hasText: "number 1" })).toBeAttached();
  expect(d.sent.at(-1)).toMatchObject({ type: "order" });

  // And by dragging it, to before a row or after the last one.
  const last = await row(page, "Wire the jack").boundingBox();
  await row(page, "The knob squeaks").dragTo(row(page, "Wire the jack"), {
    targetPosition: { x: 200, y: (last?.height ?? 0) - 4 },
  });
  await expect(order()).toHaveText(["Draw the panel", "Wire the jack", "The knob squeaks"]);
  await row(page, "Wire the jack").dragTo(row(page, "Draw the panel"), {
    targetPosition: { x: 200, y: 4 },
  });
  await expect(order()).toHaveText(["Wire the jack", "Draw the panel", "The knob squeaks"]);
  expect(d.sent.at(-1)).toEqual({ type: "order", ids: [jack, panel, squeak] });
});

test("each project has a backlog of its own, and nothing is dragged into another (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  for (let n = 1; n < 8; n++) d.issue(`Part ${n}`);
  d.other.issue("Hear stations at night");
  await open(page, d);
  await openIssues(page, "Backlog");
  await expect(head(page)).toContainText(
    "In each project, agents start with the first one that's ready.",
  );
  const synths = column(page, "Synth");
  const radio = column(page, "Radio");
  await expect(synths.locator("ol .pick")).toHaveCount(5);
  await expect(radio.locator("ol .pick")).toHaveText(["Hear stations at night"]);
  const writes = d.sent.length;
  await row(page, "Draw the panel").dragTo(row(page, "Hear stations at night"));
  await expect(radio.locator("ol .pick")).toHaveCount(1);
  expect(d.sent).toHaveLength(writes);
  await button(synths, "Show all 10").click();
  await expect(synths.locator("ol .pick")).toHaveCount(10);
});

test("a view the owner saved brings its filters back, also after a restart (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openIssues(page);
  await expect(button(view(page), "Your views")).toHaveCount(0);
  await filter(page, "Type").selectOption({ label: "Bugs" });
  await own(page).check();
  await button(view(page), "Save view").click();
  const name = view(page).getByLabel("Name of the view");
  await expect(name).toBeFocused();
  await name.fill("What squeaks");
  await page.keyboard.press("Enter");
  await expect(view(page).getByText("Saved. What squeaks is under Your views.")).toBeVisible();
  await expect(button(view(page), "Save view")).toBeFocused();

  await page.reload();
  await openIssues(page, "Board");
  await expect(filter(page, "Type").locator("option:checked")).toHaveText("Tasks and bugs");
  await button(view(page), "Your views").click();
  await button(view(page), "What squeaks").click();
  await expect(button(view(page), "List")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page, "Type").locator("option:checked")).toHaveText("Bugs");
  await expect(own(page)).toBeChecked();
  await expect(titles(page)).toHaveText(["The cable is loose", "The knob squeaks"]);
  await button(view(page), "Your views").click();
  await button(view(page), "Delete What squeaks").click();
  await expect(button(view(page), "Your views")).toHaveCount(0);
  await expect(button(view(page), "Save view")).toBeFocused();
});

test("the search at the top opens each view of Issues (B133)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  for (const name of ["Board", "Backlog", "Epics"] as const) {
    await command(page, name);
    await expect(button(view(page), name)).toHaveAttribute("aria-pressed", "true");
  }
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [899, 700],
  [360, 740],
] as const)
  test(`the list, the board and the backlog fit in a window of ${width} by ${height} (W21, B133)`, async ({
    page,
  }) => {
    const d = await desk();
    synth(d);
    d.issue("A title that goes on and on, so long that there is no column with room for all of it");
    d.other.issue("Hear stations at night");
    await open(page, d, { width, height });
    const narrow = width < 900;
    await openIssues(page);
    expect(await sideways(page)).toBe(0);
    const wide = await row(page, "Draw the panel").boundingBox();
    const key = await row(page, "Draw the panel").getByText("SY-3").boundingBox();
    const state = await row(page, "Draw the panel").locator(".issue-state").boundingBox();
    // In a narrow window the status stands below the title, on a line of its own.
    if (narrow) expect(state?.y).toBeGreaterThan((key?.y ?? 0) + (key?.height ?? 0));
    else expect(Math.abs((state?.y ?? 0) - (key?.y ?? 0))).toBeLessThan(12);
    expect(wide?.width).toBeLessThanOrEqual(width);
    if (narrow) {
      await expect(view(page).getByRole("columnheader")).toHaveCount(0);
      await filter(page, "Order").selectOption({ label: "By title" });
      await expect(titles(page).nth(1)).toHaveText("Draw the panel");
      // The panel covers the page.
      await button(view(page), "Draw the panel").click();
      expect((await issue(page).boundingBox())?.width).toBe(width);
      await button(issue(page), "Back to list").click();
      await expect(button(view(page), "Draw the panel")).toBeFocused();
    } else await expect(filter(page, "Order")).toBeHidden();

    await issuesView(page, "Board");
    expect(await sideways(page)).toBe(0);
    const one = view(page).getByRole("navigation", { name: "Status to show" });
    if (narrow) {
      await expect(column(page, "Review")).toBeVisible();
      await expect(column(page, "In progress")).toBeHidden();
      await button(one, /^In progress/).click();
      await expect(column(page, "Review")).toBeHidden();
      await button(view(page), "Tune the filter").click();
      await button(issue(page), "Back to board").click();
      await expect(cards(page, "In progress")).toHaveText(["Tune the filter"]);
    } else {
      await expect(one).toBeHidden();
      for (const name of ["To do", "In progress", "Review", "Done"])
        await expect(column(page, name)).toBeVisible();
    }
    await issuesView(page, "Backlog");
    expect(await sideways(page)).toBe(0);
    await button(view(page), "Move Wire the jack up").click();
    await expect(column(page, "Synth").locator("ol .pick").first()).toHaveText("Wire the jack");
  });

test("in a narrow window the board opens on what waits for the owner, and stays on what they chose (W21, B133)", async ({
  page,
}) => {
  const d = await desk();
  const { panel } = synth(d);
  await open(page, d, { width: 700, height: 740 });
  await openIssues(page, "Board");
  const one = view(page).getByRole("navigation", { name: "Status to show" });
  const shown = async (name: string) => {
    await expect(one.locator("[aria-pressed=true]")).toHaveText(new RegExp(`^${name}`));
    await expect(view(page).locator(".issue-column:visible")).toHaveAccessibleName(name);
  };
  // Work that waits for a check, although there is something to do and to finish before it.
  await shown("Review");
  await expect(cards(page, "Review")).toHaveText(["Print the case"]);
  // What the owner looks for next is somewhere else.
  await words(page).fill("panel");
  await shown("To do");
  // It stays there when they move the last one out of it.
  const card = row(page, "Draw the panel");
  await button(card, "Move Draw the panel").click();
  await button(card, "Start it myself").click();
  await expect.poll(() => d.item(panel).stage).toBe("Doing");
  await shown("To do");
  await expect(column(page, "To do")).toContainText("Nothing here.");
  // What they choose stays, whatever the filters say, and when they come back.
  await button(one, /^Done/).click();
  await words(page).fill("");
  await shown("Done");
  await issuesView(page, "List");
  await issuesView(page, "Board");
  await shown("Done");
  await goTo(page, "Projects");
  await goTo(page, "Issues");
  await shown("Done");
});

test("a project with nothing in it says what to do (B133)", async ({ page }) => {
  const d = await desk();
  await open(page, d);
  await openIssues(page);
  await expect(view(page)).toContainText("There are no issues yet.");
  await issuesView(page, "Board");
  await expect(column(page, "To do")).toContainText("Nothing here.");
  await issuesView(page, "Backlog");
  await expect(view(page)).toContainText("The backlog is empty.");
  await expect(topBar(page).getByRole("button", { name: "New issue" })).toBeVisible();
});

test("opening Issues doesn't read every project again (B133, B134)", async ({ page }) => {
  const d = await desk();
  d.issue("Tune the filter");
  await open(page, d);
  await page.evaluate(() => {
    const { portfolio } = window as unknown as { portfolio: { list: () => unknown } };
    const list = portfolio.list;
    Object.assign(window, { reads: 0 });
    portfolio.list = () => {
      (window as unknown as { reads: number }).reads++;
      return list();
    };
  });
  const reads = () => page.evaluate(() => (window as unknown as { reads: number }).reads);
  for (const name of ["Issues", "Projects", "Issues"] as const) await goTo(page, name);
  await expect(row(page, "Tune the filter")).toBeVisible();
  expect(await reads()).toBe(0);
  // What an agent writes is still read, once Hub hears of it.
  d.issue("Order the knobs");
  await leave(page);
  await hears(page);
  await expect(row(page, "Order the knobs")).toBeVisible();
  expect(await reads()).toBeGreaterThan(0);
});
