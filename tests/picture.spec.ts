import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, openPicture } from "./fixtures/idea-page";
import { choose, issue, issuesView, topBar, view } from "./fixtures/nav";

/* The big picture of the chosen projects on Issues (W21, W23, H37, H38, B132): epics in columns,
   ideas below, and what belongs to no epic. A stubbed desktop answers by the store's rules.
   Everything in it is made up. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const column = (page: Page, name: "Now" | "Next" | "Later") =>
  view(page).getByRole("region", { name, exact: true });
const card = (page: Page, title: string) =>
  view(page).locator(".epic-card", { has: page.getByRole("button", { name: title, exact: true }) });
const cards = (page: Page, name: "Now" | "Next" | "Later") =>
  column(page, name).locator(".epic-card h3");
const ideas = (page: Page) => view(page).getByRole("region", { name: "Ideas" });
const idea = (page: Page, title: string) =>
  ideas(page).locator(".idea-card", {
    has: page.getByRole("button", { name: title, exact: true }),
  });
const what = (page: Page) => issue(page).getByRole("region", { name: "What should become of it" });
/** The pointer leaves the page's own part, so that everything goes where it belongs. */
const leave = async (page: Page) => {
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const kept = (d: IdeaDesk, title: string) => {
  const id = d.idea(title, "", { agent: "" });
  d.decide(id, { outcome: "park" }, -10, "");
  return id;
};
const epic = (d: IdeaDesk, title: string, lane: string, more: object = {}) =>
  d.issue(title, { kind: "Epic", lane, ...more });
const criteria = (n: number) => ({
  criteria: Array.from({ length: n }, (_, i) => ({ text: `Point ${i + 1}` })),
});
/** What a synth is for: three epics, two requirements, and ideas of everyone. */
function synth(d: IdeaDesk) {
  d.p = { ...d.p, brief: "\n# A synth that fits in a coat pocket\n\nIt runs on one cell." };
  const play = epic(d, "Play a tune", "Now");
  const clock = epic(d, "Follow a clock", "Next");
  const box = epic(d, "Print the case", "Later");
  const tune = d.need("Stay in tune", { ...criteria(4), capability: play });
  const filter = d.piece("Tune the filter", [tune], { parent: play });
  d.issue("Draw the panel", { parent: play, stage: "Done" });
  d.claim(filter, -8);
  d.ask(filter, "Metal or plastic?", -7, true);
  const echo = kept(d, "Tape echo");
  return { play, clock, box, tune, filter, echo };
}

test("the big picture has a card for each epic, in its column, with what stands on it (W21, W23, B132)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.issue("Order the case");
  epic(d.other as IdeaDesk, "Hear stations at night", "Now");
  await open(page, d);
  await openPicture(page);
  const head = view(page).locator(".issues-head");
  await expect(head.getByRole("heading", { level: 1 })).toHaveText("Issues");
  await expect(head).toContainText("What each project is heading for.");
  await expect(head).toContainText("4 epics, 1 idea");
  // With several projects each card says which one it is in.
  await expect(cards(page, "Now")).toHaveText(["Hear stations at night", "Play a tune"]);
  await expect(card(page, "Hear stations at night")).toContainText("RA-1 · Radio");
  await expect(card(page, "Play a tune")).toContainText("SY-1 · Synth");

  await choose(page, "Synth");
  await expect(head).toContainText("The goal: A synth that fits in a coat pocket");
  await expect(head).toContainText("3 epics, 1 idea");
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(cards(page, "Next")).toHaveText(["Follow a clock"]);
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  const play = card(page, "Play a tune");
  for (const words of ["1 of 2 done", "Requirement, 0 of 4 met", "1 waits for you"])
    await expect(play).toContainText(words);
  await expect(play).toContainText("SY-1");
  await expect(play).not.toContainText("Synth");
  await expect(card(page, "Print the case")).toContainText("No issues yet");

  // The sign opens its issues in place, and nothing else.
  const sign = button(play, "2 issues in Play a tune");
  await expect(sign).toHaveAttribute("aria-expanded", "false");
  await expect(play.getByRole("listitem")).toHaveCount(0);
  await sign.click();
  await expect(sign).toHaveAttribute("aria-expanded", "true");
  await expect(play.locator(".epic-rows li")).toHaveText([
    /SY-4 Tune the filter.*Waiting on you/,
    /SY-5 Draw the panel.*Done/,
  ]);
  await expect(issue(page)).toHaveCount(0);
  await play.getByRole("button", { name: /Draw the panel/ }).click();
  await expect(issue(page).getByRole("heading", { name: "Draw the panel" })).toBeFocused();
  // It stays open while the owner is somewhere else.
  await page.keyboard.press("Escape");
  await issuesView(page, "List");
  await expect(view(page).getByRole("button", { name: /Order the case/ })).toBeVisible();
  await issuesView(page, "Big picture");
  await expect(play.locator(".epic-rows li")).toHaveCount(2);

  // What belongs to no epic is one folded line at the end.
  const loose = view(page).locator(".big-picture details").last();
  await expect(loose.locator("summary")).toHaveText("1 issue belongs to no epic");
  await expect(loose.getByRole("button")).toHaveCount(0);
  await loose.locator("summary").click();
  await expect(loose.getByRole("listitem")).toHaveText([/SY-\d+ Order the case.*To do/]);
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [360, 740],
] as const)
  test(`the big picture and its panel fit in a window of ${width} by ${height} (W21, B132)`, async ({
    page,
  }) => {
    const d = await desk();
    synth(d);
    d.decide(d.idea("A second voice", "It plays the root note."), {
      leave: true,
      note: "worth keeping",
    });
    epic(d, "A name that goes on so long that no column has room for it", "Next");
    await d.loose("Plant shelf");
    await open(page, d, { width, height });
    await openPicture(page);
    expect(await sideways(page)).toBe(0);
    const [now, next] = [
      await column(page, "Now").boundingBox(),
      await column(page, "Next").boundingBox(),
    ];
    // Side by side while there is room, and else one below the other.
    if (width > 680) expect(next?.y).toBe(now?.y);
    else expect(next?.x).toBe(now?.x);
    await page.screenshot({ path: `test-results/picture-${width}.png` });

    const back = button(issue(page), "Back to the list");
    for (const [name, open] of [
      ["epic", () => button(card(page, "Play a tune"), "Play a tune").click()],
      ["idea", () => button(ideas(page), "A second voice").click()],
      ["loose", () => button(ideas(page), "Plant shelf").click()],
    ] as const) {
      await open();
      await expect(issue(page).getByRole("heading", { level: 2 }).first()).toBeFocused();
      expect(await sideways(page)).toBe(0);
      expect(await issue(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
      await page.screenshot({ path: `test-results/picture-${name}-${width}.png` });
      const box = await issue(page).boundingBox();
      if (width < 900) {
        // It takes the whole width, and a button leads back.
        expect(box?.width).toBe(width);
        await back.click();
      } else {
        // It lies over the page, so no column gets narrower for it.
        await expect(back).toBeHidden();
        expect((await column(page, "Now").boundingBox())?.width).toBe(now?.width);
        await button(issue(page), "Close").click();
      }
      await expect(issue(page)).toHaveCount(0);
    }
    await expect(button(ideas(page), "Plant shelf")).toBeFocused();
  });

test("a card goes to another column by its menu, at once and with Undo (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play } = synth(d);
  await open(page, d);
  await openPicture(page);
  // By keyboard alone. The focus goes along with the card.
  const menu = button(view(page), "Move Play a tune");
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(button(view(page), "Move to Now")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(button(view(page), "Move to Next")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(cards(page, "Later")).toHaveText(["Play a tune", "Print the case"]);
  await expect(menu).toBeFocused();
  await expect(bar(page)).toContainText("Moved SY-1 to Later.");
  expect(d.item(play).lane).toBe("Later");
  // What stands on it goes along.
  await expect(card(page, "Play a tune")).toContainText("Requirement, 0 of 4 met");
  await button(bar(page), "Undo").click();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(bar(page)).toContainText("Moved SY-1 back to Now.");
  expect(d.item(play).lane).toBe("Now");

  // Escape closes the menu alone.
  await menu.click();
  await page.keyboard.press("Escape");
  await expect(button(view(page), "Move to Later")).toBeHidden();
  await expect(menu).toBeFocused();
});

test("a card shows where it was dropped before Hub has answered, and goes back if it can't (B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play } = synth(d);
  await open(page, d);
  await openPicture(page);
  let answer = () => {};
  const slow = new Promise<void>((done) => {
    answer = done;
  });
  d.slow = slow;
  await card(page, "Play a tune").dragTo(column(page, "Later"));
  await expect(cards(page, "Later")).toHaveText(["Play a tune", "Print the case"]);
  await expect(cards(page, "Now")).toHaveCount(0);
  answer();
  await expect(bar(page)).toContainText("Moved SY-1 to Later.");
  await expect(cards(page, "Later")).toHaveCount(2);
  expect(d.item(play).lane).toBe("Later");

  // Nothing gets there any more: the card is where it was, and the bar says why.
  d.down = 9;
  await card(page, "Play a tune").dragTo(column(page, "Now"));
  await expect(bar(page).getByRole("status").last()).not.toContainText("Moved");
  await expect(cards(page, "Later")).toHaveText(["Play a tune", "Print the case"]);
  await expect(cards(page, "Now")).toHaveCount(0);
  expect(d.item(play).lane).toBe("Later");
});

test("an idea becomes an epic where it is dropped, or an issue in the epic under it (H38, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play, tune, echo } = synth(d);
  const strap = kept(d, "A strap");
  epic(d.other as IdeaDesk, "Hear stations at night", "Now");
  await d.loose("Plant shelf");
  await open(page, d);
  await openPicture(page);
  const key = await idea(page, "Tape echo").locator(".dim").innerText();
  await idea(page, "Tape echo").dragTo(column(page, "Next"), { targetPosition: { x: 60, y: 8 } });
  await expect(cards(page, "Next")).toHaveText(["Follow a clock", "Tape echo"]);
  await expect(idea(page, "Tape echo")).toHaveCount(0);
  // The same item with the same key, and its history says what it was.
  expect(d.item(echo)).toMatchObject({ kind: "Epic", lane: "Next", suggestion: "accepted" });
  expect(key).toContain((await card(page, "Tape echo").locator(".dim").first().innerText()).trim());
  await expect(bar(page)).toContainText(/SY-\d+ is now an epic under Next\./);
  await button(bar(page), "Undo").click();
  await expect(idea(page, "Tape echo")).toBeVisible();
  await expect(cards(page, "Next")).toHaveText(["Follow a clock"]);
  expect(d.item(echo)).toMatchObject({ kind: "Issue", suggestion: "parked" });

  // On an epic that serves one requirement it counts toward that as well.
  await idea(page, "Tape echo").dragTo(card(page, "Play a tune"));
  await expect(card(page, "Play a tune")).toContainText("1 of 3 done");
  await expect(bar(page)).toContainText(/is now an issue in “Play a tune”\..*SY-R1/);
  expect(d.item(echo)).toMatchObject({ parent: play, cites: [tune], suggestion: "accepted" });
  await button(bar(page), "Undo").last().click();
  await expect(card(page, "Play a tune")).toContainText("1 of 2 done");
  await expect(idea(page, "Tape echo")).toBeVisible();
  expect(d.item(echo)).toMatchObject({ parent: null, suggestion: "parked" });
  expect(d.item(echo).cites ?? []).toEqual([]);

  // It can't go in an epic of another project. Nothing is written, and the bar says why.
  const sent = d.sent.length;
  await idea(page, "A strap").dragTo(card(page, "Hear stations at night"));
  await expect(bar(page)).toContainText(
    "“A strap” is an idea in “Synth”, so it can't go in an epic of “Radio”.",
  );
  expect(d.sent).toHaveLength(sent);
  expect(d.item(strap).suggestion).toBe("parked");
  // One with no project has no columns to go to yet.
  await expect(idea(page, "Plant shelf")).not.toHaveAttribute("draggable", "true");
});

test("nothing moves under the owner while an agent writes, and it does once they leave (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { box } = synth(d);
  d.delegate();
  await open(page, d);
  await openPicture(page);
  await button(card(page, "Play a tune"), "2 issues in Play a tune").click();
  await button(card(page, "Follow a clock"), "Follow a clock").click();
  await expect(issue(page).getByRole("heading", { name: "Follow a clock" })).toBeFocused();
  // Back in the page, with the panel open.
  await card(page, "Play a tune").hover();
  d.act(
    { type: "edit", id: box, fields: { kind: "Epic", title: "Print the case", lane: "Now" } },
    2,
    "Coordinator",
  );
  const idea2 = d.idea("A quieter fan", "", { minutes: 2, agent: "Scout" });
  d.decide(idea2, { leave: true, note: "It hums" }, 3);
  await hears(page);
  await expect(idea(page, "A quieter fan")).toBeVisible();
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  await expect(card(page, "Print the case")).toContainText("An agent moved this to Now");
  await expect(card(page, "Play a tune").locator(".epic-rows li")).toHaveCount(2);
  await expect(issue(page).getByRole("heading", { name: "Follow a clock" })).toBeVisible();
  // The new idea is after those the owner sees already.
  await expect(ideas(page).locator(".idea-card .pick")).toHaveText(["Tape echo", "A quieter fan"]);
  await leave(page);
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Print the case"]);
  await expect(card(page, "Print the case")).not.toContainText("An agent moved this");
  await expect(ideas(page).locator(".idea-card .pick")).toHaveText(["A quieter fan", "Tape echo"]);
});

test("an agent's write while a card is dragged leaves it in the owner's hand (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play, box } = synth(d);
  await open(page, d);
  await openPicture(page);
  const from = await card(page, "Play a tune").boundingBox();
  const to = await column(page, "Next").boundingBox();
  if (!from || !to) throw Error("Nothing to drag");
  await page.mouse.move(from.x + 40, from.y + 60);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 200, { steps: 8 });
  await expect(column(page, "Next")).toHaveAttribute("data-over", "true");
  d.act(
    { type: "edit", id: box, fields: { kind: "Epic", title: "Print the case", lane: "Now" } },
    2,
    "Coordinator",
  );
  await hears(page);
  await expect(card(page, "Print the case")).toContainText("An agent moved this to Now");
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  await page.mouse.move(to.x + 70, to.y + 210, { steps: 3 });
  await page.mouse.up();
  await expect(cards(page, "Next")).toHaveText(["Play a tune", "Follow a clock"]);
  await expect(bar(page)).toContainText("Moved SY-1 to Next.");
  expect(d.item(play).lane).toBe("Next");
  expect(d.item(box).lane).toBe("Now");
});

test("the panel says where an idea came from, and each thing it can become can be undone (H38, B132)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  const voice = d.idea("A second voice", "It plays the root note, like SY-1.", { minutes: -30 });
  d.decide(voice, { leave: true, note: "worth keeping, but see <b>SY-2</b>" });
  await open(page, d);
  await openPicture(page);
  await expect(idea(page, "A second voice")).toContainText("from Builder");
  await expect(idea(page, "A second voice")).toContainText("Waits for you");
  await button(ideas(page), "A second voice").click();
  const panel = issue(page);
  await expect(what(page)).toContainText("From Builder, 30 min ago.");
  await expect(what(page)).toContainText(
    "Coordinator passed it on: worth keeping, but see <b>SY-2</b>",
  );
  // An agent's own words are only text, but a key in them leads there.
  await expect(what(page).locator("b", { hasText: "SY-2" })).toHaveCount(0);
  await expect(button(what(page), "SY-2")).toBeVisible();
  // What it asks is right here, so nothing sends the owner to the Inbox for it.
  await expect(panel).not.toContainText("It waits for your answer");

  // What the coordinator said stays when somebody advises after it.
  d.decide(voice, { outcome: "park", note: "I'd wait a year" }, 1, "Builder");
  await hears(page);
  await expect(what(page)).toContainText("Coordinator passed it on: worth keeping");
  await expect(what(page)).toContainText("Builder would park this.");
  await expect(what(page)).toContainText("I'd wait a year");

  await button(what(page), "An epic under Later").click();
  await expect(cards(page, "Later")).toHaveText(["Print the case", "A second voice"]);
  await expect(what(page)).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "A second voice" })).toBeFocused();
  await expect(bar(page)).toContainText("is now an epic under Later.");
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toBeVisible();

  const form = what(page).locator("form");
  await form.getByLabel("Epic").selectOption({ label: "SY-1 · Play a tune" });
  await expect(form).toContainText("It goes to the end of Up next.");
  await expect(form).toContainText("It counts toward SY-R1 then.");
  await button(form, "Add it").click();
  await expect(card(page, "Play a tune")).toContainText("1 of 3 done");
  expect(d.item(voice).cites).toHaveLength(1);
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toBeVisible();
  await expect(card(page, "Play a tune")).toContainText("1 of 2 done");

  await button(what(page), "Keep it as an idea").click();
  await expect(idea(page, "A second voice")).not.toContainText("Waits for you");
  await expect(bar(page)).toContainText(/Kept SY-\d+ as an idea\./);
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "A second voice")).toContainText("Waits for you");

  await button(what(page), "Drop it").click();
  await expect(idea(page, "A second voice")).toHaveCount(0);
  await expect(bar(page)).toContainText(/Dropped SY-\d+\. You'll find it in All work\./);
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "A second voice")).toBeVisible();
});

test("what a coordinator still sorts is one line, and what nobody sorted is counted there too (H37, B132)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  kept(d, "Tape echo");
  d.idea("Third voice");
  d.idea("Read a card", "", { agent: "Scout" });
  await open(page, d);
  await openPicture(page);
  const line = ideas(page).getByRole("checkbox", {
    name: "Show 2 from agents that a coordinator still sorts",
  });
  await expect(ideas(page).getByRole("heading")).toHaveText("Ideas 1");
  await expect(ideas(page).locator(".idea-card")).toHaveCount(1);
  await line.check();
  await expect(ideas(page).getByRole("heading")).toHaveText("Ideas 3");
  await expect(idea(page, "Third voice")).toContainText(
    "from Builder, a coordinator still sorts it",
  );
  await button(ideas(page), "Third voice").click();
  await expect(what(page)).toContainText(
    "This waits for a coordinator. You can answer it yourself",
  );
  // It stays open for the next visit.
  await page.keyboard.press("Escape");
  await issuesView(page, "List");
  await issuesView(page, "Big picture");
  await expect(line).toBeChecked();
});

test("an idea needs one line, and goes where the owner says (H37, B132)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openPicture(page);
  const field = ideas(page).getByLabel("Add an idea");
  const where = ideas(page).getByLabel("Project of the idea");
  await expect(where.locator("option")).toHaveText(["No project yet", "Synth", "Radio"]);
  await field.fill("Plant shelf");
  await page.keyboard.press("Enter");
  await expect(idea(page, "Plant shelf")).toContainText("No project yet · from you");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(bar(page)).toContainText("Added “Plant shelf” to Ideas.");
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "Plant shelf")).toHaveCount(0);

  await field.fill("Fold flat");
  await where.selectOption("Synth");
  await button(ideas(page), "Add").click();
  await expect(idea(page, "Fold flat")).toContainText(/SY-\d+ · Synth · from you/);
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "Fold flat")).toHaveCount(0);

  // What is typed stays while the owner looks elsewhere. Of one project there is nothing to choose.
  await field.fill("Glow in the dark");
  await issuesView(page, "List");
  await issuesView(page, "Big picture");
  await expect(field).toHaveValue("Glow in the dark");
  await choose(page, "Radio");
  await expect(where).toHaveCount(0);
  await button(ideas(page), "Add").click();
  await expect(idea(page, "Glow in the dark")).toContainText("RA-1 · from you");
  // One that isn't saved stays in the field, with the reason.
  d.other.down = 9;
  await field.fill("Louder");
  await button(ideas(page), "Add").click();
  await expect(ideas(page).getByRole("alert")).toBeVisible();
  await expect(field).toHaveValue("Louder");
});

test("the choice of projects filters it, and says what it leaves out (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.decide(d.idea("A second voice"), { leave: true, note: "worth keeping" });
  epic(d.other as IdeaDesk, "Hear stations at night", "Now");
  await d.loose("Plant shelf");
  await open(page, d);
  await openPicture(page);
  await expect(ideas(page).locator(".idea-card")).toHaveCount(3);
  await choose(page, "Radio");
  const left = view(page).locator(".left-out");
  // What waits for the owner is never left out without a word.
  await expect(left).toContainText(
    "5 more in other projects and 1 without a project, and 2 of them wait for you",
  );
  await expect(view(page).locator(".issues-head")).toContainText("This project has no goal yet.");
  await expect(cards(page, "Now")).toHaveText(["Hear stations at night"]);
  await expect(column(page, "Next")).toContainText("Nothing here. Drag an epic or an idea in.");
  await expect(ideas(page)).toContainText("No ideas yet. Write one down, however rough.");
  await button(left, "Show all projects").click();
  await expect(left).toHaveCount(0);
  await expect(topBar(page).getByRole("list", { name: "Chosen projects" })).toHaveCount(0);
  await expect(ideas(page).locator(".idea-card")).toHaveCount(3);
});

test("j and k go through cards and ideas, and Enter opens the panel (W23, B132)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.issue("Order the case");
  await open(page, d);
  await openPicture(page);
  await choose(page, "Synth");
  await page.locator("body").press("j");
  const focused = (title: string | RegExp) =>
    expect(view(page).getByRole("button", { name: title, exact: true })).toBeFocused();
  await focused("Play a tune");
  for (const title of ["Follow a clock", "Print the case", "Tape echo"]) {
    await page.keyboard.press("j");
    await focused(title);
  }
  // The folded ones aren't rows, and it stops at the end.
  await page.keyboard.press("j");
  await focused("Tape echo");
  await page.keyboard.press("k");
  await page.keyboard.press("k");
  await focused("Follow a clock");
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("heading", { name: "Follow a clock" })).toBeFocused();
  // Neither key leaves the panel, and Escape goes back to the card.
  await page.keyboard.press("j");
  await expect(issue(page).getByRole("heading", { name: "Follow a clock" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await focused("Follow a clock");
  // In a field they are letters.
  await ideas(page).getByLabel("Add an idea").pressSequentially("jk");
  await expect(ideas(page).getByLabel("Add an idea")).toHaveValue("jk");
});

test("a project with nothing in it says so, and takes its first idea (B132)", async ({ page }) => {
  const d = await desk();
  await open(page, d, { width: 360, height: 740 });
  await openPicture(page);
  await choose(page, "Synth");
  await expect(view(page).locator(".issues-head")).toContainText("0 epics, 0 ideas");
  for (const name of ["Now", "Next", "Later"] as const)
    await expect(column(page, name)).toContainText("Nothing here.");
  // There is nothing to fold and nothing that was left out.
  await expect(view(page).locator(".big-picture details")).toHaveCount(0);
  await expect(view(page).locator(".left-out")).toContainText("Nothing");
  expect(await sideways(page)).toBe(0);
  await ideas(page).getByLabel("Add an idea").fill("Tape echo");
  await button(ideas(page), "Add").click();
  await button(ideas(page), "Tape echo").click();
  // There is no epic to choose, so it would be an issue by itself.
  await expect(what(page).locator("form")).toContainText("An issue");
  await expect(what(page).getByLabel("Epic", { exact: true })).toHaveCount(0);
  await button(what(page), "An epic under Now").click();
  await button(issue(page), "Back to the list").click();
  await expect(cards(page, "Now")).toHaveText(["Tape echo"]);
  await expect(ideas(page)).toContainText("No ideas yet.");
});
