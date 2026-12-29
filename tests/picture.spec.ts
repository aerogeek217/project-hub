import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, leave, open, openPicture, placed, sideways } from "./fixtures/idea-page";
import {
  choose,
  chooseMore,
  ideaField,
  ideaIn,
  ideasColumn as ideas,
  issue,
  issueRow,
  issuesView,
  openProject,
  projectIssues,
  says,
  topBar,
  view,
} from "./fixtures/nav";

/* The epics of the chosen projects on Issues (W21, W23, H37, H38, B132, B152, B153): in columns, with
   the ideas first, and below them what belongs to no epic. How one is closed is in epics.spec.ts, and
   what else the ideas do in ideas-column.spec.ts. A stubbed desktop answers by the store's rules.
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
const idea = (page: Page, title: string) =>
  ideas(page).locator(".idea-note", {
    has: page.getByRole("button", { name: title, exact: true }),
  });
const what = ideaIn;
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

test("there is a card for each epic, in its column, with what stands on it (W21, W23, B132)", async ({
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
  // The columns say the rest, so there is no line above them.
  await expect(head.locator(".issues-hint")).toHaveCount(0);
  // With several projects each card says which one it is in.
  await expect(cards(page, "Now")).toHaveText(["Hear stations at night", "Play a tune"]);
  await expect(card(page, "Hear stations at night")).toContainText("Radio");
  await expect(card(page, "Play a tune")).toContainText("Synth");

  await choose(page, "Synth");
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(cards(page, "Next")).toHaveText(["Follow a clock"]);
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  // A card is a title, a bar and one line.
  const says = (title: string) => card(page, title).locator(".epic-says");
  await expect(says("Play a tune")).toHaveText("1 of 2 done, 1 waiting for you");
  await expect(says("Print the case")).toHaveText("No issues yet");
  await expect(card(page, "Print the case").locator(".epic-bar")).toHaveCount(0);

  // What belongs to no epic is one folded line at the end.
  const loose = view(page).locator(".big-picture details").last();
  await expect(loose.locator("summary")).toHaveText("1 issue doesn't belong to an epic");
  await expect(loose.getByRole("button")).toHaveCount(0);
  await loose.locator("summary").click();
  await expect(loose.getByRole("listitem")).toHaveText([/SY-\d+ Order the case.*To do/]);
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [360, 740],
] as const)
  test(`the epics and the panel fit in a window of ${width} by ${height} (W21, B132)`, async ({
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

    // With no room beside the epics the ideas are a line above them, so that they aren't pushed down.
    const strip = button(ideas(page), "Show the ideas, 3, 1 waiting for you");
    if (width < 900) {
      expect((await ideas(page).boundingBox())?.height).toBeLessThan(60);
      await strip.click();
      await expect(button(ideas(page), "Collapse ideas")).toBeFocused();
      expect(await sideways(page)).toBe(0);
    } else {
      await expect(strip).toBeHidden();
      expect((await ideas(page).boundingBox())?.y).toBe(now?.y);
      expect((await ideas(page).boundingBox())?.x).toBeLessThan(now?.x ?? 0);
    }

    const back = button(issue(page), "Back to epics");
    for (const [name, open] of [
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
  const menu = button(view(page), "More for Play a tune");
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
  await expect(card(page, "Play a tune")).toContainText("1 of 2 done");
  await button(bar(page), "Undo").click();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(bar(page)).toContainText("Undone. SY-1 is back under Now.");
  expect(d.item(play).lane).toBe("Now");

  // Escape closes the menu alone.
  await menu.click();
  await page.keyboard.press("Escape");
  await expect(button(view(page), "Move to Later")).toBeHidden();
  await expect(menu).toBeFocused();

  // One that isn't saved is back where it was, and the focus with it.
  let answer = () => {};
  d.slow = new Promise<void>((done) => {
    answer = done;
  });
  d.down = 9;
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(cards(page, "Next")).toHaveText(["Play a tune", "Follow a clock"]);
  await expect(menu).toBeFocused();
  answer();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await expect(menu).toBeFocused();
  expect(d.item(play).lane).toBe("Now");
  // Undo that doesn't get through can be tried again.
  d.down = 0;
  await menu.click();
  await button(view(page), "Move to Later").click();
  await expect(bar(page)).toContainText("Moved SY-1 to Later.");
  d.down = 9;
  await button(bar(page), "Undo").last().click();
  await expect(bar(page)).toContainText("Hub couldn't confirm that this was undone.");
  d.down = 0;
  await button(bar(page), "Try again").click();
  await expect(bar(page)).toContainText("Undone. SY-1 is back under Now.");
  expect(d.item(play).lane).toBe("Now");
});

test("the panel lies over the epics alone, and beside every list (W21, B132)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Tape echo").click();
  await expect(issue(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();
  await expect(issue(page)).not.toHaveAttribute("data-beside", "true");
  // The project's own list has room for it, also after the epics were looked at.
  await openProject(page);
  await projectIssues(page, true);
  await issueRow(page, "Tape echo").click();
  await expect(issue(page)).toHaveAttribute("data-beside", "true");
});

test("a long column and many ideas come in parts, and a card that is moved shows where it went (W21, B136)", async ({
  page,
}) => {
  const d = await desk();
  for (let n = 1; n <= 40; n++) epic(d, `Part ${n}`, "Later");
  epic(d, "Follow a clock", "Next");
  for (let n = 1; n <= 35; n++) kept(d, `Thought ${n}`);
  for (let n = 1; n <= 32; n++) await d.loose(`Guess ${n}`, `Guess ${n}`, "Scout");
  await open(page, d);
  await openPicture(page);
  const later = cards(page, "Later");
  await expect(later).toHaveCount(30);
  await expect(column(page, "Later").getByRole("heading", { level: 2 })).toHaveText("Later 40");
  await expect(ideas(page).locator(".idea-note")).toHaveCount(30);
  await button(ideas(page), "Show 5 more").press("Enter");
  await expect(ideas(page).locator(".idea-note")).toHaveCount(35);
  await expect(ideas(page).locator(".pick").nth(30)).toBeFocused();
  // Those of agents come the same way, once they are unfolded (B91).
  await button(ideas(page), /32 .*from agents/).click();
  const theirs = ideas(page).getByRole("list", { name: "Ideas of agents" });
  await expect(theirs.locator(".idea-note")).toHaveCount(30);
  await button(ideas(page), "Show 2 more").press("Enter");
  await expect(theirs.locator(".idea-note")).toHaveCount(32);
  await expect(theirs.locator(".pick").nth(30)).toBeFocused();
  // It comes last there, and still has the focus.
  await button(view(page), "More for Follow a clock").click();
  await button(view(page), "Move to Later").click();
  await expect(later).toHaveCount(41);
  await expect(later.last()).toHaveText("Follow a clock");
  await expect(button(view(page), "More for Follow a clock")).toBeFocused();
  await page.reload();
  await openPicture(page);
  await button(column(page, "Later"), "Show 11 more").press("Enter");
  await expect(later).toHaveCount(41);
  await expect(column(page, "Later").locator("[data-pick]").nth(30)).toBeFocused();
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
  await idea(page, "Tape echo").dragTo(column(page, "Next"), { targetPosition: { x: 60, y: 8 } });
  await expect(cards(page, "Next")).toHaveText(["Follow a clock", "Tape echo"]);
  await expect(idea(page, "Tape echo")).toHaveCount(0);
  // It is the same item, and its history says what it was.
  expect(d.item(echo)).toMatchObject({ kind: "Epic", lane: "Next", suggestion: "accepted" });
  await expect(bar(page)).toContainText(/You made SY-\d+ an epic under Next\./);
  await button(bar(page), "Undo").click();
  await expect(idea(page, "Tape echo")).toBeVisible();
  await expect(cards(page, "Next")).toHaveText(["Follow a clock"]);
  expect(d.item(echo)).toMatchObject({ kind: "Issue", suggestion: "parked" });

  // On an epic it asks first, as wherever agents get something to do by it. The drop saves nothing.
  const before = d.sent.length;
  await idea(page, "Tape echo").dragTo(card(page, "Play a tune"));
  await expect(what(page).getByRole("heading", { name: "Work on this?" })).toBeFocused();
  await expect(what(page).getByLabel(/^Epic/).locator("option:checked")).toHaveText(
    "SY-1: Play a tune",
  );
  expect(d.sent).toHaveLength(before);
  // One that serves one requirement counts toward that as well.
  await button(what(page), "Add to backlog").click();
  await expect(card(page, "Play a tune")).toContainText("1 of 3 done");
  await expect(bar(page)).toContainText(/You added SY-\d+ to “Play a tune”\..*SY-R1/);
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
    "“A strap” is an idea in “Synth”, so it can't be added to an epic in “Radio”.",
  );
  expect(d.sent).toHaveLength(sent);
  expect(d.item(strap).suggestion).toBe("parked");
  // One with no project has no columns to go to yet.
  await expect(idea(page, "Plant shelf")).not.toHaveAttribute("draggable", "true");
});

/** An agent moves, finishes, adds and files. All of it would show. */
function busy(d: IdeaDesk, box: string, minutes = 2) {
  const fields = { kind: "Epic", title: "Print the case", lane: "Now" };
  d.act({ type: "edit", id: box, fields } as never, minutes, "Coordinator");
  const more = { kind: "Epic", title: "Louder", lane: "Now" };
  d.act({ type: "create", fields: more } as never, minutes, "Coordinator");
  const fan = d.idea("A quieter fan", "", { minutes, agent: "Scout" });
  d.decide(fan, { leave: true, note: "It hums" }, minutes + 1);
  d.act({ type: "create", fields: { kind: "Issue", title: "Loose end" } } as never, 3, "Scout");
}
const newer = (page: Page) => button(view(page), "Show new changes");

test("nothing moves while the owner is in the page, and what it says is so now (W21, B132, B141)", async ({
  page,
}) => {
  const d = await desk();
  const { box, clock } = synth(d);
  d.issue("Order the case");
  d.delegate();
  await open(page, d);
  await openPicture(page);
  await view(page).locator("summary", { hasText: "belong to an epic" }).click();
  await button(ideas(page), "Tape echo").click();
  await expect(issue(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();
  // Back in the page, with the panel open.
  await card(page, "Play a tune").hover();
  await expect(newer(page)).toBeHidden();
  const was = await placed(page);
  busy(d, box);
  d.reword(clock, "Follow a clock or a phone");
  await hears(page);
  await expect(newer(page)).toBeVisible();
  // Not a row or a height of it, also not in the lists at the end.
  expect(await placed(page)).toEqual(was);
  // One that is in another lane by now says so where it stands, and the heads count what is there.
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  await expect(card(page, "Print the case")).toContainText("Under Now now");
  await expect(column(page, "Now").getByRole("heading", { level: 2 })).toHaveText("Now 3");
  await expect(card(page, "Louder")).toHaveCount(0);
  await expect(card(page, "Follow a clock or a phone")).toBeVisible();
  await leave(page);
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Print the case", "Louder"]);
  await expect(card(page, "Follow a clock or a phone")).toBeVisible();
  await expect(ideas(page).locator(".idea-note .pick")).toHaveText(["A quieter fan", "Tape echo"]);
  await expect(view(page).locator("summary", { hasText: "belong to an epic" })).toHaveText(
    "2 issues don't belong to an epic",
  );
  await expect(newer(page)).toBeHidden();
});

test("the page stays where it is when something above it gets the focus (W21, B125, B132)", async ({
  page,
}) => {
  const d = await desk();
  for (let i = 1; i <= 30; i++) epic(d, `Epic ${i}`, "Now");
  await open(page, d);
  await openPicture(page);
  const from = 1200;
  const y = () => page.evaluate(() => Math.round(window.scrollY));
  const focus = async (what: Locator) => {
    await page.evaluate((to) => window.scrollTo(0, to), from);
    await what.evaluate((el: HTMLElement) => el.focus());
    await expect(what).toBeFocused();
    return y();
  };
  const above = [
    button(view(page).locator(".issues-head"), "Epics"),
    topBar(page).getByRole("button", { name: "All projects" }),
    topBar(page).getByRole("button", { name: "New issue" }),
  ];
  for (const one of above) expect(await focus(one)).toBe(from);
  // What is in the page itself still comes out from below the head.
  const card = button(view(page), "Epic 2");
  await page.evaluate((to) => window.scrollTo(0, to), from);
  await card.evaluate((el: HTMLElement) => el.focus());
  const head = await view(page).locator(".issues-head").boundingBox();
  const box = await card.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual((head?.y ?? 0) + (head?.height ?? 0));
});

test("a small button shows what has changed, and moves nothing itself (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play, box } = synth(d);
  const print = d.issue("Print a hinge", { parent: box });
  await open(page, d);
  await openPicture(page);
  await card(page, "Play a tune").hover();
  // What they wouldn't see is nothing to say: this one is folded.
  d.reword(print, "Print two hinges");
  await hears(page);
  await expect(newer(page)).toBeHidden();
  busy(d, box);
  await hears(page);
  await expect(newer(page)).toBeVisible();
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await newer(page).click();
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Print the case", "Louder"]);
  await expect(newer(page)).toBeHidden();
  await expect(button(view(page), "Epics")).toBeFocused();

  // Every way to change what is shown shows it all.
  const late = async (title: string, what: () => Promise<unknown>) => {
    epicBy(d, title);
    await hears(page);
    await expect(newer(page)).toBeVisible();
    await expect(card(page, title)).toHaveCount(0);
    await what();
    await expect(card(page, title)).toBeVisible();
    await expect(newer(page)).toBeHidden();
  };
  await late("One", () => view(page).locator("summary", { hasText: "belong to an epic" }).click());
  await late("Two", () => choose(page, "Synth"));
  await card(page, "Play a tune").hover();
  // And so does what they do, here, in the panel or in the bar.
  await late("Three", () => card(page, "Play a tune").dragTo(column(page, "Later")));
  expect(d.item(play).lane).toBe("Later");
  await late("Four", async () => {
    await button(bar(page), "Undo").last().click();
    await card(page, "Print the case").hover();
  });
  await late("Five", async () => {
    await (await ideaField(page)).fill("Fold flat");
    await page.keyboard.press("Enter");
  });
});
/** A new epic of an agent's, under Next. */
const epicBy = (d: IdeaDesk, title: string) =>
  d.act(
    { type: "create", fields: { kind: "Epic", title, lane: "Next" } } as never,
    5,
    "Coordinator",
  );

test("a pointer that only rests on the page holds it for a minute and no longer (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { box } = synth(d);
  await open(page, d);
  await openPicture(page);
  await card(page, "Play a tune").hover();
  busy(d, box);
  await hears(page);
  await expect(newer(page)).toBeVisible();
  await page.clock.runFor(40_000);
  // Any key says that they are still there.
  await page.keyboard.press("Shift");
  await page.clock.runFor(50_000);
  await expect(cards(page, "Now")).toHaveText(["Play a tune"]);
  await page.clock.runFor(11_000);
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Print the case", "Louder"]);
  // From then on it keeps up by itself, until they touch it again.
  epicBy(d, "One");
  await hears(page);
  await expect(card(page, "One")).toBeVisible();
  await page.mouse.move(400, 402);
  epicBy(d, "Two");
  await hears(page);
  await expect(newer(page)).toBeVisible();
  await expect(card(page, "Two")).toHaveCount(0);
});

test("what the owner drags goes by how it is now, and they hear what changed (W21, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play, box } = synth(d);
  const voice = d.idea("A second voice", "Two at once");
  await open(page, d);
  await openPicture(page);
  const from = await card(page, "Print the case").boundingBox();
  const to = await column(page, "Next").boundingBox();
  if (!from || !to) throw Error("Nothing to drag");
  await page.mouse.move(from.x + 40, from.y + 45);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 50, { steps: 8 });
  await expect(column(page, "Next")).toHaveAttribute("data-over", "true");
  busy(d, box);
  await hears(page);
  // It stays in their hand.
  await expect(cards(page, "Later")).toHaveText(["Print the case"]);
  await page.mouse.move(to.x + 70, to.y + 56, { steps: 3 });
  await page.mouse.up();
  await expect(bar(page)).toContainText(
    "Moved SY-3 to Next. It had been moved to Now in the meantime.",
  );
  await expect(cards(page, "Next")).toHaveText(["Follow a clock", "Print the case"]);
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Louder"]);
  expect(d.item(box).lane).toBe("Next");
  await button(bar(page), "Undo").last().click();
  await expect(cards(page, "Now")).toHaveText(["Play a tune", "Print the case", "Louder"]);

  // An idea says at once what it says by now, and is that when they drag it.
  await button(ideas(page), /from agents/).click();
  await idea(page, "A second voice").hover();
  d.act(
    { type: "edit", id: voice, fields: { kind: "Issue", title: "A third voice" } } as never,
    6,
    "Builder",
  );
  await hears(page);
  // What changes once it is in their hand they haven't read, so it stays one.
  const third = await idea(page, "A third voice").boundingBox();
  const next = await column(page, "Next").boundingBox();
  if (!third || !next) throw Error("Nothing to drag");
  await page.mouse.move(third.x + 60, third.y + third.height - 8);
  await page.mouse.down();
  await page.mouse.move(next.x + 60, next.y + 10, { steps: 8 });
  d.act(
    { type: "edit", id: voice, fields: { kind: "Issue", title: "A fourth voice" } } as never,
    7,
    "Builder",
  );
  await hears(page);
  await page.mouse.move(next.x + 70, next.y + 14, { steps: 3 });
  await page.mouse.up();
  await expect(bar(page)).toContainText(
    "This has changed since you read it, so nothing was saved.",
  );
  await expect(idea(page, "A fourth voice")).toBeVisible();
  expect(d.item(voice)).toMatchObject({ suggestion: "open", kind: "Issue" });
  expect(d.item(play).lane).toBe("Now");
});

test("the panel says where an idea came from, and each thing it can become can be undone (H38, B132)", async ({
  page,
}) => {
  const d = await desk();
  const { play } = synth(d);
  const voice = d.idea("A second voice", "It plays the root note, like SY-1.", { minutes: -30 });
  d.decide(voice, { leave: true, note: "worth keeping, but see <b>SY-2</b>" });
  await open(page, d);
  await openPicture(page);
  await expect(idea(page, "A second voice")).toContainText("Builder's idea");
  await expect(idea(page, "A second voice")).toContainText("Waiting for you");
  await button(ideas(page), "A second voice").click();
  const panel = issue(page);
  await expect(says(what(page))).toHaveText(
    "Builder had this idea, and you decide whether agents build it.",
  );
  await expect(what(page)).toContainText(
    "Coordinator left this to you.worth keeping, but see <b>SY-2</b>",
  );
  // An agent's own words are only text, but a key in them leads there.
  await expect(what(page).locator("b", { hasText: "SY-2" })).toHaveCount(0);
  await expect(button(what(page), "SY-2")).toBeVisible();
  // What it asks is right here, so nothing sends the owner to the Inbox for it.
  await expect(panel).not.toContainText("Waiting for your answer");

  // What the coordinator said stays when someone advises after it.
  d.decide(voice, { outcome: "park", note: "I'd wait a year" }, 1, "Builder");
  await hears(page);
  await expect(what(page)).toContainText("Coordinator left this to you.worth keeping");
  await button(what(page), "Show it").click();
  await expect(what(page)).toContainText("Builder suggests this");
  await expect(what(page)).toContainText("I'd wait a year");
  // It is an answer like the others, said in the bar with its Undo, and isn't there twice.
  await button(what(page), "Keep for later").click();
  await expect(bar(page)).toContainText(/You kept SY-\d+ for later\./);
  await expect(panel.locator(".last-answer")).toHaveText(
    /^You kept this for later at \d+:\d\d [AP]M\.Undo$/,
  );
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toContainText("Coordinator left this to you.");

  await chooseMore(what(page), "Convert to epic…");
  await expect(what(page)).toContainText("Nobody works on it until it has issues.");
  await button(what(page), "Convert to epic under Later").click();
  await expect(cards(page, "Later")).toHaveText(["Print the case", "A second voice"]);
  await expect(what(page).getByRole("region", { name: "Work on this?" })).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "A second voice" })).toBeFocused();
  await expect(bar(page)).toContainText("an epic.");
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toBeVisible();

  const form = what(page);
  await form.getByLabel(/^Epic/).selectOption({ label: "SY-1: Play a tune" });
  await expect(form).toContainText(/It'll be .* in the backlog\. Agents can start on it then\./);
  await expect(form).toContainText("It'll also be linked to SY-R1.");
  await button(form, "Add to backlog").click();
  await expect(card(page, "Play a tune")).toContainText("1 of 3 done");
  expect(d.item(voice).cites).toHaveLength(1);
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toBeVisible();
  await expect(card(page, "Play a tune")).toContainText("1 of 2 done");

  // In no epic it is under nothing, wherever it was, and Undo puts it back there.
  await form.getByLabel(/^Epic/).selectOption({ label: "SY-1: Play a tune" });
  d.change(voice, { parent: play }, 1);
  await hears(page);
  await form.getByLabel(/^Epic/).selectOption({ label: "None" });
  await button(form, "Add to backlog").click();
  await expect(bar(page)).toContainText(/You added SY-\d+ to the backlog\./);
  expect(d.item(voice)).toMatchObject({ parent: null, suggestion: "accepted" });
  await button(bar(page), "Undo").last().click();
  await expect(what(page)).toBeVisible();
  expect(d.item(voice)).toMatchObject({ parent: play, suggestion: "open" });

  await button(what(page), "Keep for later").click();
  await expect(idea(page, "A second voice")).not.toContainText("Waiting for you");
  await expect(bar(page)).toContainText(/You kept SY-\d+ for later\./);
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "A second voice")).toContainText("Waiting for you");

  await button(what(page), "Won't do").click();
  await expect(idea(page, "A second voice")).toHaveCount(0);
  await expect(bar(page)).toContainText(
    /You decided not to do SY-\d+\. You can still find it in Issues by its number\./,
  );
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
  const line = button(ideas(page), /2 .*from agents/);
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await expect(ideas(page).getByRole("heading", { level: 2 })).toHaveText("Ideas 1");
  await expect(ideas(page).locator(".idea-note")).toHaveCount(1);
  await line.click();
  await expect(ideas(page).locator(".idea-note")).toHaveCount(3);
  await expect(idea(page, "Third voice")).toContainText("Builder's idea");
  await button(ideas(page), "Third voice").click();
  await expect(what(page)).toContainText("your coordinator will decide on it first");
  await expect(what(page)).toContainText("You can also decide yourself.");
  // It stays open for the next visit.
  await page.keyboard.press("Escape");
  await issuesView(page, "List");
  await issuesView(page, "Epics");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(idea(page, "Third voice")).toBeVisible();
});

test("an idea needs one line, and goes where the owner says (H37, B132)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await openPicture(page);
  const field = await ideaField(page);
  const where = ideas(page).getByLabel("Project of the idea");
  await expect(where.locator("option")).toHaveText(["No project yet", "Synth", "Radio"]);
  await field.fill("Plant shelf");
  await page.keyboard.press("Enter");
  await expect(idea(page, "Plant shelf")).toContainText(/Your idea.*No project yet/);
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(bar(page)).toContainText("Added “Plant shelf” to Ideas.");
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "Plant shelf")).toHaveCount(0);

  await field.fill("Fold flat");
  await where.selectOption("Synth");
  await button(ideas(page), "Add").click();
  await expect(idea(page, "Fold flat")).toContainText(/Your idea.*Synth/);
  await button(bar(page), "Undo").last().click();
  await expect(idea(page, "Fold flat")).toHaveCount(0);

  // The next one can be typed while the first is still being saved.
  let answer = () => {};
  d.slow = new Promise<void>((done) => {
    answer = done;
  });
  await field.fill("Sing along");
  await page.keyboard.press("Enter");
  await field.fill("Sing alone");
  answer();
  await expect(idea(page, "Sing along")).toBeVisible();
  await expect(field).toHaveValue("Sing alone");

  // What is typed stays while the owner looks elsewhere. Of one project there is nothing to choose.
  await field.fill("Glow in the dark");
  await issuesView(page, "List");
  await issuesView(page, "Epics");
  await ideaField(page);
  await expect(field).toHaveValue("Glow in the dark");
  await choose(page, "Radio");
  await expect(where).toHaveCount(0);
  await button(ideas(page), "Add").click();
  await expect(idea(page, "Glow in the dark")).toContainText("Your idea");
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
  await expect(ideas(page).locator(".idea-note")).toHaveCount(3);
  await choose(page, "Radio");
  const left = view(page).locator(".left-out");
  // What waits for the owner is never left out without a word.
  await expect(left).toContainText(
    "5 more in other projects and 1 without a project, and 2 of them are waiting for you",
  );
  await expect(cards(page, "Now")).toHaveText(["Hear stations at night"]);
  await expect(column(page, "Next")).toContainText("Nothing here. Drag in an epic or an idea.");
  await expect(ideas(page)).toContainText("Have an idea? Write it down, however rough.");
  await button(left, "Show all projects").click();
  await expect(left).toHaveCount(0);
  await expect(topBar(page).getByRole("list", { name: "Chosen projects" })).toHaveCount(0);
  await expect(ideas(page).locator(".idea-note")).toHaveCount(3);
});

test("j and k go through ideas and cards, and Enter opens what they are on (W23, B132)", async ({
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
  await focused("Tape echo");
  for (const title of ["Play a tune", "Follow a clock", "Print the case"]) {
    await page.keyboard.press("j");
    await focused(title);
  }
  // The folded ones aren't rows, and it stops at the end.
  await page.keyboard.press("j");
  await focused("Print the case");
  await page.keyboard.press("k");
  await focused("Follow a clock");
  // An epic is a page, and an idea opens in the panel. Escape goes back to the card.
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Follow a clock");
  await page.keyboard.press("Escape");
  await focused("Follow a clock");
  await page.keyboard.press("k");
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();
  // Neither key leaves the panel.
  await page.keyboard.press("j");
  await expect(issue(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await focused("Tape echo");
  // In a field they are letters.
  const field = await ideaField(page);
  await field.pressSequentially("jk");
  await expect(field).toHaveValue("jk");
});

test("a project with nothing in it says so, and takes its first idea (B132)", async ({ page }) => {
  const d = await desk();
  await open(page, d, { width: 360, height: 740 });
  await openPicture(page);
  await choose(page, "Synth");
  for (const name of ["Now", "Next", "Later"] as const)
    await expect(column(page, name)).toContainText("Nothing here.");
  // There is nothing to fold and nothing that was left out.
  await expect(view(page).locator(".big-picture details")).toHaveCount(0);
  await expect(view(page).locator(".left-out")).toContainText("Nothing");
  expect(await sideways(page)).toBe(0);
  await button(ideas(page), "Show the ideas, 0").click();
  await (await ideaField(page)).fill("Tape echo");
  await button(ideas(page), "Add").click();
  await button(ideas(page), "Tape echo").click();
  // There is no epic to choose, so it would be an issue by itself.
  await expect(what(page).getByLabel(/^Epic/)).toHaveCount(0);
  await chooseMore(what(page), "Convert to epic…");
  await button(what(page), "Convert to epic under Now").click();
  await button(issue(page), "Back to epics").click();
  await expect(cards(page, "Now")).toHaveText(["Tape echo"]);
  await expect(ideas(page)).toContainText("Have an idea? Write it down, however rough.");
});
