import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { WorkInput } from "../packages/contracts/work";
import type { WholeCheckDesk } from "./fixtures/whole-check-desk";

/* Checking a whole requirement, and requirements on Now and elsewhere (B62). A stubbed desktop
   answers by the rules every write follows, on a synthetic project. */
const at = new Date(2026, 11, 22, 12);
const header = (page: Page) => page.getByRole("banner");
const home = (page: Page) => header(page).getByRole("link", { name: /^Now/ });
const view = (page: Page) => page.locator("main > .page");
const region = (page: Page, name: string) => view(page).getByRole("region", { name });
/** What needs the owner, on Now. */
const need = (page: Page, text: string | RegExp) =>
  page.getByRole("list", { name: "Needs you" }).getByRole("button").filter({ hasText: text });
const inbox = (page: Page) => page.getByRole("region", { name: "Requests", exact: true });
const rows = (page: Page) => inbox(page).locator(".inbox-row");
const pane = (page: Page) => inbox(page).getByRole("complementary", { name: "Details" });
const title = (page: Page) => pane(page).getByRole("heading", { level: 2 });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });
const press = (scope: Locator, name: string) => button(scope, name).click();
/** The box that says a criterion isn't met. */
const unmet = (page: Page, text: string) =>
  pane(page).getByRole("checkbox", { name: `Not met: ${text}`, exact: true });
const goesBack = (page: Page) => pane(page).getByRole("group", { name: "What goes back" });
/** A piece of the work, folded or open, by its key. */
const piece = (page: Page, key: string) =>
  pane(page).locator("details.whole-piece", { hasText: key });
const what = "What went wrong (optional)";
/** What moved since the owner read the check, beside the answer. */
const moved = (page: Page) => pane(page).locator(".whole-moved");
/** The part at the top that the owner asked for with Show what changed. */
const changed = (page: Page) =>
  pane(page).getByRole("region", { name: "Changed since you read it" });
/** The second click of a double-click. */
const again = (one: Locator) => one.dispatchEvent("click", { detail: 2 });
const shot = (page: Page, name: string, fullPage = true) =>
  page.screenshot({ path: `test-results/whole-check-${name}.png`, fullPage });
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
/** What is amber without waiting on the owner: nothing should be. */
const strays = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter(
        (e) => getComputedStyle(e).color === "rgb(122, 70, 0)" && !e.closest("[data-tone=wait]"),
      )
      .map((e) => e.outerHTML.slice(0, 80)),
  );
/** How many pixels of what has the focus are above the window, or behind what stays at its bottom. */
const hidden = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return "Nothing has the focus";
    const { top, bottom } = e.getBoundingClientRect();
    let edge = innerHeight;
    for (const over of document.querySelectorAll(".whole-answer,.answer"))
      if (over.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING)
        edge = Math.min(edge, over.getBoundingClientRect().top);
    return Math.max(0, Math.ceil(-top), Math.ceil(bottom - edge));
  });
/** The whole of what has the focus is in sight, once the page has had a frame, which the clock gives it. */
const clear = (page: Page) =>
  expect
    .poll(async () => {
      await page.clock.runFor(20);
      return hidden(page);
    })
    .toBe(0);
const scrolled = (page: Page) => page.evaluate(() => scrollY);

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/whole-check-desk")>(
    fileURLToPath(new URL("./fixtures/whole-check-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.WholeCheckDesk(at);
}
/** Opens Now, with a desktop that keeps the project in the fixture and has no picture to show. */
async function open(page: Page, d: WholeCheckDesk, width = 1280, height = 900) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => [d.p]);
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.addInitScript((prefs) => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
    };
    let changes = 0;
    const asked: string[] = [];
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      picturesAsked: asked,
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        images: async (cmd: { request: string }) => {
          asked.push(cmd.request);
          return { type: "read", problem: "gone" };
        },
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: [], events: [], changes }),
      },
    });
  }, defaults());
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(region(page, "Needs you")).toBeVisible();
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
/** Lets an answer's five seconds pass. */
async function wait(page: Page) {
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5000);
}

test("the owner passes a requirement made of three pieces with one answer (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, checks } = d.three();
  await open(page, d);
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
  await need(page, "Stay in tune for an hour").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Synth · SY-R1 · Builder and Third");
  await expect(rows(page)).toContainText(
    "3 pieces: Trim the oscillator, Warm up in the box, Log the drift",
  );
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for an hour");
  await expect(pane(page)).toContainText("It holds its pitch from a cold start");
  // Each criterion with what the agents say of it, as their word. Nothing is ticked for the owner.
  await expect(pane(page).locator(".whole-criteria > li")).toHaveText([
    /A cold start settles within two minutes.*Builder says it's met · SY-1.*Settled after 80 seconds/s,
    /An hour later it is within three cents.*Third says it's met · SY-2.*Two cents after an hour/s,
    /Battery and mains sound the same.*Third didn't test this/s,
  ]);
  await expect(pane(page).getByRole("checkbox")).toHaveCount(3);
  await expect(pane(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "three");

  // Each piece folds with its own words, credited to whoever sent it.
  await expect(pane(page)).not.toContainText("Leave it on for an hour");
  await piece(page, "SY-2").locator("summary").first().click();
  await expect(piece(page, "SY-2")).toContainText("Warm up in the box · Third");
  await expect(piece(page, "SY-2")).toContainText("The heater holds 40 degrees.");
  await expect(piece(page, "SY-2")).toContainText("Leave it on for an hour and play an A.");
  await shot(page, "three-open");

  await press(pane(page), "Pass");
  await expect(bar(page)).toContainText("SY-R1 passed. Saving in 5 seconds.");
  await expect(pane(page)).toContainText("Your answer is being saved.");
  await press(bar(page), "Undo");
  await expect(button(pane(page), "Pass")).toBeEnabled();
  await page.clock.runFor(6000);
  expect(d.sent).toEqual([]);
  // What was unfolded stays so.
  await expect(piece(page, "SY-2")).toContainText("The heater holds 40 degrees.");

  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified. SY-1, SY-2 and SY-3 are closed.");
  await expect(inbox(page)).toContainText("Nothing is waiting on you here.");
  expect(d.sent).toEqual([
    {
      type: "verify",
      requests: checks,
      requirements: [expect.objectContaining({ id: tune, met: true })],
    },
  ]);

  // The desktop wrote it a minute later than it is here, so let that pass.
  await page.clock.runFor(90_000);
  await home(page).click();
  await expect(region(page, "Landed this week").getByRole("listitem")).toHaveText([
    /SY-R1 Stay in tune for an hour.*Synth · Verified by you · 3 pieces of work · Today/s,
  ]);
  await expect(page.locator(".now-summary")).toContainText(
    "1 requirement was verified and 3 pieces of work landed this week.",
  );
  await expect(region(page, "Projects").locator("tbody")).toContainText("1 of 1 verified");
});

test("one piece stands open, and Pass is in reach without scrolling (B62)", async ({ page }) => {
  const d = await desk();
  d.one();
  await open(page, d, 1280, 620);
  await need(page, "Last a day on one charge").click();
  await expect(title(page)).toHaveText("SY-R1 Last a day on one charge");
  await expect(pane(page)).toContainText("It sleeps after five minutes without a key.");
  await expect(pane(page)).toContainText("Leave it alone for five minutes, then press a key.");
  await expect(pane(page).locator("details.whole-piece")).toHaveCount(0);
  // An agent saying that it isn't met is its word too, and ticks nothing.
  await expect(pane(page)).toContainText("Builder says it isn't met");
  await expect(pane(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(pane(page)).toContainText(/Done earlier.*SY-1 Fit a bigger cell/s);
  for (const name of ["Pass", "Pass with follow-ups…", "Fail…"])
    await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
  await shot(page, "one", false);
  // It stays there while the owner reads on.
  await button(pane(page), "Open SY-R1").scrollIntoViewIfNeeded();
  await expect(button(pane(page), "Pass")).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "one-whole");
});

test("after one requirement the next comes up with its own check (B62)", async ({ page }) => {
  const d = await desk();
  d.three();
  d.one();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await press(pane(page), "Pass");
  await wait(page);
  await expect(title(page)).toHaveText("SY-R2 Last a day on one charge");
  await expect(unmet(page, "Eight hours of play")).toBeVisible();
  await expect(pane(page)).toContainText("It sleeps after five minutes without a key.");
  await expect(rows(page)).toBeFocused();
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R2 is verified.");
  expect(d.sent.map((one) => one.type)).toEqual(["verify", "verify"]);
});

test("the owner says what isn't met, and only the piece it is about goes back (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, checks } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  // With nothing ticked, Fail… leads to the first box and can't be sent yet.
  await press(pane(page), "Fail…");
  await expect(unmet(page, "A cold start settles within two minutes")).toBeFocused();
  await expect(pane(page)).toContainText("Tick what isn't met.");
  await expect(button(pane(page), "Fail and file a bug")).toBeDisabled();
  await press(pane(page), "Cancel");
  await expect(button(pane(page), "Fail…")).toBeFocused();

  // Ticking a box is enough by itself. The piece whose evidence covers it is ticked already.
  await unmet(page, "An hour later it is within three cents").check();
  await expect(goesBack(page).getByRole("checkbox")).toHaveCount(3);
  const back = (key: string) => goesBack(page).getByRole("checkbox", { name: key });
  await expect(back("SY-1")).not.toBeChecked();
  await expect(back("SY-2")).toBeChecked();
  await expect(back("SY-3")).not.toBeChecked();
  await expect(pane(page)).toContainText(
    "Sends SY-2 back to Third and files a bug. SY-1 and SY-3 are accepted.",
  );
  await expect(pane(page).getByLabel("Bug title")).toHaveValue(
    "Not met: An hour later it is within three cents",
  );
  await expect(button(pane(page), "Pass")).toHaveCount(0);
  // Enter on a box is no answer.
  await back("SY-3").focus();
  await page.keyboard.press("Enter");
  await expect(back("SY-3")).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(back("SY-3")).toBeChecked();
  await expect(pane(page)).toContainText("Sends SY-2 and SY-3 back and files a bug.");
  await pane(page).getByLabel(what).fill("It was flat after an hour");
  await expect(pane(page).getByLabel("Bug title")).toHaveValue("It was flat after an hour");
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "fail");

  await press(pane(page), "Fail and send back");
  await expect(bar(page)).toContainText("SY-R1 failed. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "SY-R1 isn't met. SY-2 and SY-3 are back in Doing, with bug SY-4. SY-1 is closed.",
  );
  expect(d.sent).toEqual([
    {
      type: "verify",
      requests: checks,
      requirements: [expect.objectContaining({ id: tune, met: false, unmet: [2] })],
      note: "It was flat after an hour",
      back: checks.slice(1),
      bug: { id: expect.any(String), title: "It was flat after an hour" },
    },
  ]);
  await press(bar(page), "Open the bug");
  await expect(view(page).locator(".inspector h2")).toHaveText("It was flat after an hour");
});

test("text that changes while the owner reads is said, shown on request, and loses nothing (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await unmet(page, "Battery and mains sound the same").check();
  const note = pane(page).getByLabel(what);
  await note.fill("Mains hums");
  await meanwhile(page, () =>
    d.rewrite(tune, {
      title: "Stay in tune for two hours",
      criteria: [{ n: 1 }, { n: 2, text: "Two hours later it is within three cents" }, { n: 3 }],
    }),
  );
  // It is said beside the answer. What they read stays as it was, and so does where they are.
  await expect(moved(page)).toHaveText("You changed SY-R1.");
  // A screen reader hears one short sentence, however much there is to read.
  await expect(pane(page).getByRole("status")).toHaveText(
    "This check has changed, so it can't be answered now.",
  );
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for an hour");
  await expect(note).toBeFocused();
  await expect(button(pane(page), "Fail and send back")).toBeDisabled();
  await shot(page, "moved");

  await press(pane(page), "Show what changed");
  await expect(changed(page).getByRole("heading")).toBeFocused();
  await expect(changed(page).getByRole("heading")).toBeInViewport();
  await expect(changed(page)).toContainText(
    /Criterion 2.*Before.*An hour later it is within three cents.*Now.*Two hours later it is within three cents/s,
  );
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for two hours");
  await expect(pane(page)).toContainText("Third says the earlier text is met");
  // The differences stand once. The sentence about the work stays without a list of its own.
  await expect(pane(page)).toContainText("You changed this after SY-1, SY-2 and SY-3 were sent");
  await expect(pane(page).getByText("What you changed", { exact: true })).toHaveCount(0);
  await expect(unmet(page, "Battery and mains sound the same")).toBeChecked();
  await expect(note).toHaveValue("Mains hums");
  await shot(page, "moved-shown");
  await press(pane(page), "Fail and send back");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 isn't met.");
});

test("an answer to text that moved is refused, says why, and is ready to give again (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await press(pane(page), "Pass with follow-ups…");
  const ups = pane(page).getByLabel("Follow-ups, one per line");
  await expect(ups).toBeFocused();
  await ups.fill("Print the tuning card");
  await press(pane(page), "Pass and add follow-up");
  await expect(bar(page)).toContainText("SY-R1 passed. Saving in 5 seconds.");
  // Written in another window, which this one hasn't heard of.
  d.rewrite(tune, { criteria: [{ n: 1 }, { n: 2 }] });
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "You changed SY-R1. Your answer wasn't saved. What you wrote is kept.",
  );
  await press(bar(page), "Read it again");
  await expect(changed(page)).toContainText(
    /Criterion 3.*Battery and mains sound the same.*Now.*Removed/s,
  );
  await expect(changed(page)).toBeInViewport();
  await expect(ups).toHaveValue("Print the tuning card");
  await press(pane(page), "Pass and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  await expect(bar(page)).toContainText("1 follow-up added.");
});

test("a lost reply says so, and the answer is made once (B62)", async ({ page }) => {
  const d = await desk();
  d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  // Refused by the disk first, so nothing was written and the owner sends it again.
  d.refuse.push({ ok: false, reason: "storage" });
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("Couldn't confirm your answer was saved.");
  await expect(button(pane(page), "Pass")).toBeEnabled();
  // Written this time, but the answer to it is lost: Hub looks before it says anything.
  d.lost = 1;
  await press(bar(page), "Try again");
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toHaveLength(1);
});

test("an agent's late link holds back the whole, and each piece can still be checked (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  const extra = d.issue("Calibrate it");
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await button(pane(page), "Pass").focus();
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  // The pane keeps the whole. The list asks about each piece, and says what it is part of.
  await expect(moved(page)).toHaveText("Coordinator linked SY-4 to SY-R1, and it isn't done yet.");
  await expect(pane(page).getByRole("status")).toHaveText(
    "This check has changed, so it can't be passed now.",
  );
  await expect(button(pane(page), "Pass")).toBeDisabled();
  // The button that does nothing says why.
  await expect(button(pane(page), "Pass")).toHaveAccessibleDescription(
    /^Coordinator linked SY-4 to SY-R1, and it isn't done yet\./,
  );
  await expect(button(pane(page), "Fail…")).toBeEnabled();
  // The owner was on Pass. The focus stays there, and a press does nothing.
  await expect(button(pane(page), "Pass")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("Part of SY-R1, 3 of 4 pieces done");
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "held-back");
  await press(pane(page), "Check only SY-2");
  await expect(title(page)).toHaveText("SY-2 Warm up in the box");
  await expect(pane(page)).toContainText("Part of SY-R1, 3 of 4 pieces done.");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-2 passed and closed.");
  expect(d.sent.map((one) => one.type)).toEqual(["close"]);
});

test("a piece the owner is on stays when the last ones arrive, with a way to the whole (B62)", async ({
  page,
}) => {
  const d = await desk();
  const quiet = d.need("Quiet when idle", { criteria: [{ text: "No hum at full gain" }] });
  const [shield, ground] = [d.piece("Shield it", [quiet]), d.piece("Ground it", [quiet])];
  d.send(shield, "Builder", -20, { changed: "The case is lined." });
  await open(page, d);
  await need(page, "Shield it").click();
  await expect(rows(page)).toContainText("Part of SY-R1, 1 of 2 pieces done");
  await press(pane(page), "Fail…");
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("It hums");
  await meanwhile(page, () => d.send(ground, "Third", 1));
  // The row is the whole now. The form, its text and the focus are where they were.
  await expect(rows(page)).toContainText("Quiet when idle");
  await expect(title(page)).toHaveText("SY-1 Shield it");
  await expect(note).toBeFocused();
  await expect(note).toHaveValue("It hums");
  await expect(pane(page)).toContainText("Part of SY-R1, 2 of 2 pieces done.");
  await shot(page, "piece-of-whole");
  await press(pane(page), "Check it whole");
  await expect(title(page)).toHaveText("SY-R1 Quiet when idle");
  // With one criterion, that is what fails. What they wrote came along.
  await press(pane(page), "Fail…");
  await expect(unmet(page, "No hum at full gain")).toBeChecked();
  await expect(pane(page).getByLabel(what)).toBeFocused();
  await expect(pane(page).getByLabel(what)).toHaveValue("It hums");
});

for (const [width, height] of [
  [1280, 900],
  [360, 740],
] as const)
  test(`a double-click on Fail opens the note, with the focus in it, at ${width} pixels (B63)`, async ({
    page,
  }) => {
    const d = await desk();
    const quiet = d.need("Quiet when idle", { criteria: [{ text: "No hum at full gain" }] });
    d.send(d.piece("Shield it", [quiet]), "Builder", -20, { changed: "The case is lined." });
    await open(page, d, width, height);
    await need(page, "Quiet when idle").click();
    await button(pane(page), "Fail…").dblclick();
    const note = pane(page).getByLabel(what);
    await expect(note).toBeFocused();
    await page.keyboard.type("It hums.");
    await expect(note).toHaveValue("It hums.");
    await button(pane(page), "Cancel").dblclick();
    await expect(note).toHaveCount(0);
    await expect(button(pane(page), "Pass")).toBeVisible();
    expect(d.sent).toEqual([]);
  });

test("a new round while the owner is on the last one is said, and only their note is kept (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { sleep } = d.one();
  await open(page, d);
  await need(page, "Last a day on one charge").click();
  await unmet(page, "A week switched off").check();
  await pane(page).getByLabel(what).fill("Dead in three days");
  await meanwhile(page, () => d.send(sleep, "Builder", 1, { changed: "It sleeps deeper." }));
  await expect(pane(page)).toContainText("Builder sent SY-2 for review again. Your note is kept.");
  await expect(title(page)).toBeFocused();
  await press(pane(page), "Open the new check");
  await expect(pane(page)).toContainText("It sleeps deeper.");
  // The tick was about the round before. What they wrote waits in the form.
  await expect(changed(page)).toContainText(
    "What you ticked is cleared, since it was about something that changed. What you wrote is kept.",
  );
  await expect(unmet(page, "A week switched off")).not.toBeChecked();
  await press(pane(page), "Fail…");
  await expect(unmet(page, "Eight hours of play")).toBeFocused();
  await expect(pane(page).getByLabel(what)).toHaveValue("Dead in three days");
});

test("a new round that came while the owner was elsewhere takes no old tick (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  const { sleep } = d.one();
  await open(page, d);
  await need(page, "Last a day on one charge").click();
  await unmet(page, "A week switched off").check();
  await pane(page).getByLabel(what).fill("Dead in three days");
  await rows(page).filter({ hasText: "Stay in tune for an hour" }).click();
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for an hour");
  await meanwhile(page, () => d.send(sleep, "Builder", 1, { changed: "It sleeps deeper." }));
  await rows(page).filter({ hasText: "Last a day on one charge" }).click();
  await expect(changed(page)).toContainText("Builder sent SY-5 for review again.");
  await expect(changed(page)).toContainText("What you ticked is cleared");
  await expect(unmet(page, "A week switched off")).not.toBeChecked();
  await expect(button(pane(page), "Pass")).toBeEnabled();
  await press(pane(page), "Fail…");
  await expect(pane(page).getByLabel(what)).toHaveValue("Dead in three days");
});

test("what the owner ticked goes along when the first requirement leaves the check (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, quiet, extra } = d.shared();
  await open(page, d);
  await need(page, "Stay in tune and 1 more").click();
  await press(pane(page), "Fail…");
  await unmet(page, "Quiet when idle").check();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  await expect(moved(page)).toHaveText("Coordinator linked SY-2 to SY-R1, and it isn't done yet.");
  // An agent's link keeps nobody from a Fail, and the page says what that leaves.
  await expect(button(pane(page), "Fail and send back")).toBeEnabled();
  await expect(pane(page)).toContainText("Sends SY-1 back to Builder and files a bug.");
  await press(pane(page), "Show what changed");
  await expect(title(page)).toHaveText("SY-R2 Quiet when idle");
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("It hums");
  await press(pane(page), "Fail and send back");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R2 isn't met.");
  expect(d.sent).toMatchObject([
    { type: "verify", requirements: [{ id: quiet, met: false }], note: "It hums" },
  ]);
});

test("a check that splits keeps each half's ticks, and says where the note went (B62)", async ({
  page,
}) => {
  const d = await desk();
  const [tune, quiet] = [
    d.need("Stay in tune", { criteria: [{ text: "All day" }] }),
    d.need("Quiet when idle", { criteria: [{ text: "No hum" }] }),
  ];
  const trim = d.piece("Trim it", [tune, quiet]);
  d.send(trim, "Builder", -30);
  d.send(d.piece("Shield it", [quiet]), "Third", -20);
  await open(page, d);
  await need(page, "Stay in tune").click();
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("Flat, and it hums");
  await meanwhile(page, () => d.unlink(trim, quiet));
  await expect(moved(page)).toHaveText("SY-1 no longer counts for SY-R2.");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("Some of what you ticked went with SY-R2.");
  await expect(unmet(page, "All day")).toBeChecked();
  await expect(note).toHaveValue("Flat, and it hums");
  await rows(page).filter({ hasText: "Quiet when idle" }).click();
  await expect(changed(page)).toContainText("What you wrote went with SY-R1.");
  await expect(unmet(page, "No hum")).toBeChecked();
  await expect(note).toHaveValue("");
  expect(await strays(pane(page))).toEqual([]);
  // Words of its own take the place of the line, which stays where it is until they are done here.
  await note.fill("It hums");
  await expect(changed(page)).toContainText("What you wrote went with SY-R1.");
  await rows(page).filter({ hasText: "Stay in tune" }).click();
  await expect(note).toHaveValue("Flat, and it hums");
  await rows(page).filter({ hasText: "Quiet when idle" }).click();
  await expect(note).toHaveValue("It hums");
  await expect(pane(page)).not.toContainText("went with");
  await expect(unmet(page, "No hum")).toBeChecked();
});

test("an answer taken back after its check split leaves each half its tick (B62)", async ({
  page,
}) => {
  const d = await desk();
  const [tune, quiet] = [
    d.need("Stay in tune", { criteria: [{ text: "All day" }] }),
    d.need("Quiet when idle", { criteria: [{ text: "No hum" }] }),
  ];
  const trim = d.piece("Trim it", [tune, quiet]);
  d.send(trim, "Builder", -30);
  d.send(d.piece("Tune it", [tune]), "Builder", -25);
  d.send(d.piece("Shield it", [quiet]), "Third", -20);
  await open(page, d);
  await need(page, "Stay in tune").click();
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("Flat, and it hums");
  // The five seconds go by only as the test says.
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await press(pane(page), "Fail and file a bug");
  await expect(bar(page)).toContainText("SY-R1 and SY-R2 failed. Saving in 5 seconds.");
  d.unlink(trim, quiet);
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(4500);
  const half = rows(page).filter({ hasText: "Stay in tune" });
  await expect(half).toContainText("2 pieces");
  await half.click();
  await expect(title(page)).toHaveText("SY-R1 Stay in tune");
  await expect(pane(page)).toContainText("Your answer is being saved.");
  // All of it was sent, so nothing is cleared yet.
  await expect(pane(page)).not.toContainText("cleared");
  await press(bar(page), "Undo");
  await expect(changed(page)).toContainText("Some of what you ticked went with SY-R2.");
  await expect(unmet(page, "All day")).toBeChecked();
  await note.fill("Flat, and it hums a lot");
  await rows(page).filter({ hasText: "Quiet when idle" }).click();
  await expect(unmet(page, "No hum")).toBeChecked();
  await expect(changed(page)).toContainText("What you wrote went with SY-R1.");
  await rows(page).filter({ hasText: "Stay in tune" }).click();
  await expect(unmet(page, "All day")).toBeChecked();
  await expect(note).toHaveValue("Flat, and it hums a lot");
  expect(d.sent).toEqual([]);
});

test("an answer that isn't saved after its check split says at once what went where (B62)", async ({
  page,
}) => {
  const d = await desk();
  const [tune, quiet] = [
    d.need("Stay in tune", { criteria: [{ text: "All day" }] }),
    d.need("Quiet when idle", { criteria: [{ text: "No hum" }] }),
  ];
  const trim = d.piece("Trim it", [tune, quiet]);
  d.send(trim, "Builder", -30);
  d.send(d.piece("Tune it", [tune]), "Builder", -25);
  d.send(d.piece("Shield it", [quiet]), "Third", -20);
  await open(page, d);
  await need(page, "Stay in tune").click();
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  await pane(page).getByLabel("What went wrong").fill("Flat, and it hums");
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await press(pane(page), "Fail and file a bug");
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  d.unlink(trim, quiet);
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(4500);
  const half = rows(page).filter({ hasText: "Stay in tune" });
  await expect(half).toContainText("2 pieces");
  await half.click();
  await expect(pane(page)).toContainText("Your answer is being saved.");
  await expect(unmet(page, "No hum")).toHaveCount(0);
  d.refuse.push({ ok: false, reason: "storage" });
  await page.clock.runFor(1000);
  await expect(bar(page)).toContainText("Couldn't confirm your answer was saved.");
  // It is theirs to say again, so nothing waits for the first letter typed here.
  await expect(changed(page)).toContainText("Some of what you ticked went with SY-R2.");
  await expect(unmet(page, "All day")).toBeChecked();
  await rows(page).filter({ hasText: "Quiet when idle" }).click();
  await expect(unmet(page, "No hum")).toBeChecked();
});

test("nothing fails that the owner didn't say, when what they ticked leaves the check (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, quiet, extra } = d.shared();
  await open(page, d);
  await need(page, "Stay in tune and 1 more").click();
  await press(pane(page), "Fail…");
  await unmet(page, "Quiet when idle").check();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await meanwhile(page, () => d.link(extra, quiet, "Coordinator", 1));
  await press(pane(page), "Show what changed");
  await expect(title(page)).toHaveText("SY-R1 Stay in tune");
  // The form is closed, or it would be about the requirement that is left.
  await expect(pane(page).getByLabel("What went wrong")).toHaveCount(0);
  await expect(changed(page)).toContainText(
    "What you ticked is cleared, since it was about something that changed. What you wrote is kept.",
  );
  await shot(page, "cleared");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toMatchObject([{ type: "verify", requirements: [{ id: tune, met: true }] }]);
});

test("a whole answered right after one of its pieces waits for that, and says so (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { checks } = d.three();
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("sy-1");
  await page.keyboard.press("Enter");
  const inspector = view(page).locator(".inspector");
  await press(inspector, "Pass");
  await expect(bar(page)).toContainText("SY-1 passed. Saving in 5 seconds.");
  await press(inspector, "Check it whole");
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for an hour");
  await press(pane(page), "Pass");
  await expect(pane(page).getByRole("alert")).toHaveText(
    "Your answer on SY-1 is being saved first.",
  );
  await expect(pane(page)).not.toContainText("Your answer is being saved.");
  await page.clock.runFor(5000);
  // It is saved, and the whole is still theirs to answer, with what is left of it.
  await expect(moved(page)).toHaveText("SY-1 was already checked.");
  await expect(pane(page).getByRole("alert")).toHaveCount(0);
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("SY-1 was already checked.");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toMatchObject([{ type: "close" }, { type: "verify", requests: checks.slice(1) }]);
});

test("what goes out with a piece isn't in its whole, until the owner takes it back (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("sy-1");
  await page.keyboard.press("Enter");
  const inspector = view(page).locator(".inspector");
  const ups = (scope: Locator) => scope.getByRole("textbox", { name: "Follow-ups, one per line" });
  await press(inspector, "Pass with follow-ups…");
  await ups(inspector).fill("Sand the edge");
  await press(inspector, "Pass and add follow-up");
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await press(inspector, "Check it whole");
  await press(pane(page), "Pass with follow-ups…");
  await expect(ups(pane(page))).toHaveValue("");
  // Taken back, it is theirs again, on the page they are on.
  await press(bar(page), "Undo");
  await expect(ups(pane(page))).toHaveValue("Sand the edge");
  await press(pane(page), "Pass and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("1 follow-up added.");
  expect(d.sent).toMatchObject([{ type: "verify", followUps: [{ title: "Sand the edge" }] }]);
});

test("work that no longer counts for the requirement is said before the answer (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, log, checks } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await meanwhile(page, () => d.unlink(log, tune));
  await expect(moved(page)).toHaveText("SY-3 no longer counts for SY-R1.");
  await expect(button(pane(page), "Pass")).toBeDisabled();
  await expect(button(pane(page), "Fail…")).toBeDisabled();
  await expect(button(pane(page), "Check only SY-3")).toBeVisible();
  await press(pane(page), "Show what changed");
  await expect(piece(page, "SY-2")).toBeVisible();
  await expect(piece(page, "SY-3")).toHaveCount(0);
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toMatchObject([{ requests: checks.slice(0, 2) }]);
});

test("a bug that is reopened under the owner's eyes leaves a way on (B62)", async ({ page }) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const trim = d.piece("Trim it", [tune]);
  const bug = d.fail(tune, d.send(trim, "Builder", -100), "It drifts", -90);
  d.move(bug, "Done", -80);
  d.send(trim, "Builder", -30);
  await open(page, d);
  await need(page, "Stay in tune").click();
  await meanwhile(page, () => d.move(bug, "Doing", 1));
  await expect(moved(page)).toHaveText("SY-R1 also needs SY-2, which isn't done yet.");
  await expect(button(pane(page), "Pass")).toBeDisabled();
  await press(pane(page), "Show what changed");
  await expect(pane(page).locator(".whole-moved")).toHaveCount(0);
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toMatchObject([{ type: "verify", closes: [bug] }]);
});

test("a bug the requirement doesn't wait for is said as well when it is opened again (B62)", async ({
  page,
}) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const trim = d.piece("Trim it", [tune]);
  const bug = d.fail(tune, d.send(trim, "Builder", -100), "It drifts", -90);
  d.unlink(bug, tune, -85);
  d.move(bug, "Done", -80);
  d.send(trim, "Builder", -30);
  await open(page, d);
  await need(page, "Stay in tune").click();
  const bugs = pane(page).getByRole("group", { name: "Bugs from your last check" });
  await expect(bugs).toContainText("SY-2 It drifts · Fixed");
  await meanwhile(page, () => d.move(bug, "Doing", 1));
  // It stays as they read it, and a Pass waits until they have seen what it closes now.
  await expect(moved(page)).toHaveText("SY-2 is open again.");
  await expect(bugs).toContainText("SY-2 It drifts · Fixed");
  await expect(button(pane(page), "Pass")).toBeDisabled();
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("SY-2 is open again.");
  await expect(bugs.getByRole("checkbox", { name: /^Close SY-2 too/ })).toBeChecked();
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  expect(d.sent).toMatchObject([{ type: "verify", closes: [bug] }]);
});

test("a correction and a proposed change are said, and stop nothing (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  await expect(moved(page)).toHaveCount(0);
  await meanwhile(page, () => d.correct(tune, { title: "Stays in tune for an hour" }));
  await expect(moved(page)).toHaveText("You corrected the wording of SY-R1.");
  await expect(pane(page).getByRole("status")).toHaveText("This check has changed.");
  await expect(button(pane(page), "Pass")).toBeEnabled();
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText(
    /Title.*Before.*Stay in tune for an hour.*Now.*Stays in tune for an hour/s,
  );
  await meanwhile(page, () => d.propose({ title: "Stay in tune all day" }, "Asked for", tune, 2));
  await expect(moved(page)).toHaveText("Builder proposes a change to SY-R1.");
  await expect(button(pane(page), "Pass")).toBeEnabled();
  await press(pane(page), "Show what changed");
  const proposal = pane(page).locator(".whole-proposal");
  await expect(proposal).toContainText(
    "Builder proposes a change to this. You check it as it reads here.",
  );
  expect(await strays(pane(page))).toEqual([]);
  await shot(page, "proposal");
  await press(proposal, "Read the change");
  await expect(
    view(page)
      .getByRole("region", { name: /^SY-R1/ })
      .locator("h3")
      .first(),
  ).toBeFocused();
});

test("what the agents say against a Pass stands out, and is said above it (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  d.one();
  await open(page, d);
  await need(page, "Last a day on one charge").click();
  const doubt = pane(page).locator(".whole-doubt");
  await expect(doubt).toHaveText("Builder says criterion 2 isn't met.");
  await expect(button(pane(page), "Pass")).toHaveAccessibleDescription(
    "Builder says criterion 2 isn't met.",
  );
  // By its weight and in words, since color alone says nothing to some.
  const says = (text: string) => pane(page).locator(".whole-reports small", { hasText: text });
  const weight = (one: Locator) => one.evaluate((e) => Number(getComputedStyle(e).fontWeight));
  await expect(says("says it isn't met")).toContainText("Builder says it isn't met");
  expect(await weight(says("says it isn't met"))).toBeGreaterThan(
    await weight(says("says it's met")),
  );
  await shot(page, "doubt");
  await rows(page).filter({ hasText: "Stay in tune for an hour" }).click();
  await expect(doubt).toHaveText("Nobody tested criterion 3.");
  expect(await weight(says("didn't test this"))).toBeGreaterThan(
    await weight(says("says it's met").first()),
  );
  // Once the owner says it isn't met themselves, the sentence is about that.
  await unmet(page, "Battery and mains sound the same").check();
  await expect(doubt).toHaveCount(0);
});

test("work done earlier says who closed it unchecked, and leads to all of it (B62)", async ({
  page,
}) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const first = d.piece("Trim it", [tune]);
  const warm = d.piece("Warm it", [tune]);
  d.shut(first, d.send(first, "Builder", -90), "Coordinator", -80);
  for (let i = 1; i <= 8; i++) d.piece(`Part ${i}`, [tune], { stage: "Done" });
  d.send(warm, "Third", -20);
  await open(page, d);
  await need(page, "Stay in tune").click();
  const done = pane(page).locator(".whole-done");
  await expect(done.getByRole("listitem")).toHaveCount(7);
  await expect(done.getByRole("listitem").first()).toHaveText(
    /SY-1 Trim it\s*Closed by Coordinator, not checked by you/,
  );
  await expect(done.getByText("not checked by you")).toHaveCount(1);
  expect(await strays(pane(page))).toEqual([]);
  await press(done, "and 3 more");
  await expect(view(page).getByRole("heading", { level: 3, name: /^SY-R1/ })).toBeFocused();
});

test("work done earlier that goes another round is said before a Pass (B62)", async ({ page }) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "From cold" }] });
  const [trim, log] = [d.piece("Trim it", [tune]), d.piece("Log the drift", [tune])];
  const says = (met: string, evidence: string) => ({
    criteria: [d.report(tune, 1, met, evidence)],
  });
  const sent = d.send(trim, "Builder", -60, says("yes", "2 cents after an hour"));
  d.send(log, "Third", -30);
  d.shut(trim, sent, "Coordinator", -20);
  await open(page, d);
  await need(page, "Stay in tune").click();
  await expect(pane(page)).toContainText("Builder says it's met");
  // Another agent takes it up again and finds that it isn't, and Coordinator closes it all the same.
  await meanwhile(page, () => d.reopen(trim, "Third"));
  await expect(moved(page)).toContainText("Third reopened SY-1, and it isn't done yet.");
  await meanwhile(page, () => {
    const verify = says("no", "40 cents, it drifts");
    const review = { type: "review", id: trim, note: "Ready", release: true, verify };
    const request = d.act(review as WorkInput, 3, "Third");
    d.shut(trim, request, "Coordinator", 4);
  });
  await expect(moved(page)).toHaveText("Coordinator closed SY-1 again.");
  // What they read is still what is there, and a Pass isn't given on it.
  await expect(pane(page)).toContainText("Builder says it's met");
  await expect(button(pane(page), "Pass")).toHaveAttribute("aria-disabled", "true");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("Coordinator closed SY-1 again.");
  await expect(pane(page)).toContainText("Third says it isn't met");
  await expect(moved(page)).toHaveCount(0);
  await expect(button(pane(page), "Pass")).toHaveAttribute("aria-disabled", "false");
  expect(d.sent).toEqual([]);
});

test("a problem reported on a piece is read before the Pass that would close it (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, trim, warm } = d.three();
  await open(page, d);
  await need(page, "Stay in tune for an hour").click();
  // While the Pass waits its five seconds.
  await press(pane(page), "Pass");
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  d.trouble(warm, "Third");
  await wait(page);
  await expect(bar(page)).toContainText(
    "Third reported a problem with SY-2 in the meantime, so your answer wasn't saved.",
  );
  await expect(button(bar(page), "Try again")).toHaveCount(0);
  await press(bar(page), "Read it again");
  const told = "SY-2: An agent task under it reported failed tests.";
  await expect(pane(page)).toContainText(told);
  await expect(pane(page)).toContainText("Changed since you read it");
  // And while they have it open.
  await meanwhile(page, () => d.trouble(trim, "Builder", 3));
  await expect(moved(page)).toContainText("SY-1: An agent task under it reported failed tests.");
  await expect(pane(page).locator(".req-concerns")).toHaveText(told);
  await expect(button(pane(page), "Pass")).toHaveAttribute("aria-disabled", "true");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("SY-1: An agent task under it reported failed tests.");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R1 is verified.");
  // The first one got there too late, and was turned down.
  expect(d.sent.at(-1)).toMatchObject({ type: "verify", requirements: [{ id: tune, met: true }] });
  expect(d.sent).toHaveLength(2);
});

test("a problem reported on work is read before its Pass, on its own page and on the item (B60)", async ({
  page,
}) => {
  const d = await desk();
  const jack = d.issue("Fit the jack");
  const request = d.send(jack, "Builder", -30, { changed: "It sits flush." });
  await open(page, d);
  await need(page, "Fit the jack").click();
  await press(pane(page), "Pass with follow-ups…");
  const ups = pane(page).getByLabel("Follow-ups, one per line");
  await ups.fill("Sand the edge");
  await press(pane(page), "Pass and add follow-up");
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  d.trouble(jack, "Third");
  await wait(page);
  await expect(bar(page)).toContainText(
    "Third reported a problem with SY-1 in the meantime, so your answer wasn't saved. What you wrote is kept.",
  );
  await press(bar(page), "Read it again");
  await expect(changed(page)).toContainText("An agent task under it reported failed tests.");
  await expect(ups).toHaveValue("Sand the edge");
  await shot(page, "problem");
  // Another one arrives under their hands. What they read stays, and so does the focus.
  const add = button(pane(page), "Pass and add follow-up");
  await expect(add).toHaveAttribute("aria-disabled", "false");
  await add.focus();
  await meanwhile(page, () => d.trouble(jack, "Builder", 3));
  const news = "Agent tasks under it reported failed tests.";
  await expect(add).toBeFocused();
  await expect(add).toHaveAccessibleDescription(news);
  await expect(changed(page)).toContainText("An agent task under it reported failed tests.");
  await shot(page, "problem-comes");
  await page.keyboard.press("Enter");
  await expect(bar(page)).not.toContainText("Saving in 5 seconds.");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText(news);
  await expect(
    changed(page).getByRole("heading", { name: "Changed since you read it" }),
  ).toBeFocused();
  await expect(button(pane(page), "Show what changed")).toHaveCount(0);

  // An item's page doesn't look for news by itself, and the answer finds out all the same.
  await page.getByRole("button", { name: "Open SY-1", exact: true }).click();
  const item = page.getByRole("region", { name: "Requests on this item" });
  await expect(item).toContainText(news);
  d.trouble(jack, "Fourth", 6);
  await press(item, "Pass and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("Fourth reported a problem with SY-1 in the meantime");
  await press(item, "Show what changed");
  await expect(item.getByRole("heading", { name: "Changed since you read it" })).toBeFocused();
  await press(item, "Pass and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("SY-1 passed and closed. 1 follow-up added.");
  expect(d.sent.at(-1)).toMatchObject({ type: "close", id: jack, request });
});

test("the second click of a double-click answers nothing and takes nothing back (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.shared();
  const day = d.need("Last a day", { criteria: [{ text: "Eight hours of play" }] });
  d.send(d.piece("Sleep when idle", [day]), "Builder", -20);
  // Here the bar comes up under the pointer.
  await open(page, d, 1280, 640);
  await need(page, "Last a day").click();
  await press(pane(page), "Fail…");
  await expect(button(pane(page), "Fail and send back")).toBeEnabled();
  await again(button(pane(page), "Fail and send back"));
  await expect(bar(page)).toHaveCount(0);
  await press(pane(page), "Cancel");
  await again(button(pane(page), "Pass"));
  await expect(bar(page)).toHaveCount(0);
  await button(pane(page), "Pass").dblclick();
  await expect(bar(page)).toContainText("SY-R3 passed. Saving in 5 seconds.");
  await again(button(bar(page), "Undo"));
  await expect(bar(page)).toContainText("SY-R3 passed.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("SY-R3 is verified.");
  expect(d.sent).toHaveLength(1);
});

test("requirements that share work are checked together, each by itself (B62)", async ({
  page,
}) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const quiet = d.need("Quiet when idle", { ref: "H33" });
  const later = d.need("Last a day");
  const trim = d.piece("Trim it", [tune, quiet, later]);
  const shield = d.piece("Shield it", [quiet]);
  d.piece("Fit a bigger cell", [later]);
  d.send(trim, "Builder", -30);
  d.send(shield, "Third", -20);
  await open(page, d);
  await expect(need(page, "Stay in tune and 1 more")).toContainText("SY-R1 and H33");
  await need(page, "Stay in tune and 1 more").click();
  await expect(title(page)).toHaveText("2 requirements that share their work");
  await expect(pane(page).getByRole("region", { name: "SY-R1 Stay in tune" })).toBeVisible();
  // What the same work counts toward and this doesn't ask about is said.
  await expect(pane(page)).toContainText("Part of SY-R3, 1 of 2 pieces done.");
  // One without criteria has a box of its own, and then a note says what is wrong.
  await unmet(page, "Quiet when idle").check();
  await expect(pane(page)).toContainText("Say what went wrong first.");
  await expect(button(pane(page), "Fail and file a bug")).toBeDisabled();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await goesBack(page).getByRole("checkbox", { name: "SY-2" }).check();
  await expect(pane(page)).toContainText("Sends SY-2 back to Third and files a bug.");
  await shot(page, "two-requirements");
  await press(pane(page), "Fail and send back");
  await wait(page);
  await expect(bar(page)).toContainText("H33 isn't met.");
  await expect(bar(page)).toContainText("SY-R1 is verified.");
});

test("what one check has no room for is said, and has its own way (B62)", async ({ page }) => {
  const d = await desk();
  const many = d.need("Ready to ship", { criteria: [{ text: "Boxed" }] });
  for (let i = 1; i <= 11; i++) d.send(d.piece(`Pack part ${i}`, [many]), "Builder", -60 + i);
  const needs = [1, 2, 3, 4, 5].map((i) => d.need(`Promise ${i}`));
  d.send(d.piece("Do it all", needs), "Third", -10);
  await open(page, d);
  await expect(need(page, "Pack part")).toHaveCount(11);
  await expect(need(page, "Pack part 1").first()).toContainText(
    "Part of SY-R1, 11 of 11 pieces done",
  );
  await expect(need(page, "doesn't fit")).toHaveCount(0);
  await need(page, "Pack part 1").first().click();
  // A row says how far it is, and the pane why each piece is asked about by itself.
  await expect(rows(page).first()).toContainText("Part of SY-R1, 11 of 11 pieces done");
  await expect(inbox(page).locator(".inbox-list")).not.toContainText("doesn't fit");
  await expect(pane(page)).toContainText(
    "Part of SY-R1, 11 of 11 pieces done. It doesn't fit in one check, so each piece has its own.",
  );
  await expect(button(pane(page), "Pass")).toBeEnabled();
  await rows(page).last().click();
  await expect(title(page)).toHaveText("4 requirements that share their work");
  await expect(pane(page)).toContainText(
    "Also part of SY-R6. One check covers up to 4 requirements, so check SY-R6 on its page after this.",
  );
  await shot(page, "no-room");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-R2, SY-R3, SY-R4 and SY-R5 are verified.");
});

test("a whole check works by keyboard at 360 pixels, with the focus always in sight (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  await open(page, d, 360, 740);
  await need(page, "Stay in tune for an hour").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(button(pane(page), "Pass")).toBeInViewport({ ratio: 1 });
  await fits(page, 360);
  await shot(page, "narrow", false);
  // Every stop on the way to the answer can be seen above it.
  const first = unmet(page, "A cold start settles within two minutes");
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  for (let i = 0; i < 6; i++) {
    await clear(page);
    await page.keyboard.press("Tab");
  }
  await expect(button(pane(page), "Pass")).toBeFocused();
  await unmet(page, "An hour later it is within three cents").focus();
  await page.keyboard.press("Space");
  await fits(page, 360);
  await pane(page).getByLabel(what).focus();
  await clear(page);
  await page.keyboard.type("Flat");
  await expect(pane(page).getByLabel(what)).toHaveValue("Flat");
  await shot(page, "narrow-fail");
  await button(pane(page), "Fail and send back").focus();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Enter");
  // Taken back, the row has the focus, and what they said is still there.
  await expect(rows(page)).toBeFocused();
  await expect(unmet(page, "An hour later it is within three cents")).toBeChecked();
  await rows(page).press("Enter");
  await expect(title(page)).toBeFocused();
  await rows(page).focus();
  await page.keyboard.press("d");
  await expect(pane(page).getByLabel(what)).toBeFocused();
  await expect(pane(page).getByLabel(what)).toHaveValue("Flat");
  await page.clock.runFor(10_000);
  expect(d.sent).toEqual([]);
});

for (const [width, height] of [
  [1280, 900],
  [1280, 740],
  [1280, 640],
  [360, 740],
] as const)
  test(`the note stays clear of the answer below it, at ${width} by ${height} (B62)`, async ({
    page,
  }) => {
    const d = await desk();
    const { tune } = d.three();
    await open(page, d, width, height);
    await need(page, "Stay in tune for an hour").click();
    await unmet(page, "An hour later it is within three cents").check();
    const note = pane(page).getByLabel(what);
    await note.fill("Mains hums");
    const row = pane(page).locator(".whole-answer");
    /** Scrolls the page until this much of the note stands above the answer, and says where. */
    const above = (pixels: number) =>
      note.evaluate((box, pixels) => {
        const edge = () =>
          document.querySelector(".whole-answer")?.getBoundingClientRect().top ?? 0;
        scrollBy({ top: box.getBoundingClientRect().top - edge() + pixels, behavior: "instant" });
        return { x: box.getBoundingClientRect().left + 30, y: edge() - pixels / 2 };
      }, pixels);
    const ways: Record<string, () => Promise<void>> = {
      focus: () => note.focus(),
      Tab: async () => {
        await piece(page, "SY-3").locator("summary").first().focus();
        await page.keyboard.press("Tab");
      },
      "the d key": async () => {
        await rows(page).focus();
        await page.keyboard.press("d");
      },
      "a click on what shows of it": async () => {
        const { x, y } = await above(24);
        await page.mouse.click(x, y);
      },
    };
    for (const [way, go] of Object.entries(ways))
      await test.step(way, async () => {
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
          scrollTo({ top: 0, behavior: "instant" });
        });
        await go();
        await expect(note).toBeFocused();
        await clear(page);
      });
    // The page moved after the press and not under it, so no text was selected.
    expect(await note.evaluate((e: HTMLTextAreaElement) => e.selectionEnd - e.selectionStart)).toBe(
      0,
    );

    // The answer grows by what an agent's or the owner's write adds to it. The note stands right above it.
    await above(64);
    const before = await row.evaluate((e) => e.clientHeight);
    await meanwhile(page, () => d.rewrite(tune, { title: "Stay in tune for two hours" }));
    await expect(button(row, "Show what changed")).toBeVisible();
    expect(await row.evaluate((e) => e.clientHeight)).toBeGreaterThan(before);
    await expect(note).toBeFocused();
    await clear(page);
    await page.keyboard.type(", and more on battery");
    await clear(page);
    await shot(page, `note-${width}-${height}`, false);
  });

test("the answer moves the page only when it hides what has the focus (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.three();
  const extra = d.issue("Calibrate it");
  await open(page, d, 1280, 740);
  await need(page, "Stay in tune for an hour").click();
  const row = pane(page).locator(".whole-answer");
  const kept = () =>
    page.evaluate(() => document.documentElement.style.getPropertyValue("--whole-answer"));
  /** Once the page knows how tall the answer is now, it gets the time to move. */
  const settled = async () => {
    await expect
      .poll(async () => {
        const tall = await row.evaluate((e: HTMLElement) => `${e.offsetHeight}px`);
        return (await kept()) === tall;
      })
      .toBe(true);
    await page.clock.runFor(500);
  };
  // The first box is far above the answer, also when that grows.
  await unmet(page, "A cold start settles within two minutes").focus();
  await clear(page);
  const at = await scrolled(page);
  await meanwhile(page, () => d.rewrite(tune, { title: "Stay in tune for two hours" }));
  await expect(button(pane(page), "Show what changed")).toBeVisible();
  await settled();
  expect(await scrolled(page)).toBe(at);
  // Its own buttons are in sight already.
  for (const name of ["Show what changed", "Pass", "Fail…"]) {
    await button(pane(page), name).focus();
    await page.clock.runFor(100);
    expect(await scrolled(page), name).toBe(at);
  }
  // The owner scrolls up to read, away from the note they are in. What an agent writes leaves them there.
  await unmet(page, "Battery and mains sound the same").check();
  await pane(page).getByLabel(what).focus();
  await clear(page);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  expect(await hidden(page)).toBeGreaterThan(0);
  const before = await row.evaluate((e) => e.clientHeight);
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 2));
  await expect(moved(page)).toContainText("Coordinator linked SY-4 to SY-R1");
  await settled();
  expect(await row.evaluate((e) => e.clientHeight)).toBeGreaterThan(before);
  expect(await scrolled(page)).toBe(0);
  await expect(pane(page).getByLabel(what)).toBeFocused();
  // Another page has all of the window again.
  expect(await kept()).toMatch(/^[1-9]\d*px$/);
  await home(page).click();
  await expect(region(page, "Needs you")).toBeVisible();
  expect(await kept()).toBe("");
});

for (const [width, height] of [
  [1280, 740],
  [360, 640],
] as const)
  test(`however much an agent links, the page stays readable, at ${width} by ${height} (B62)`, async ({
    page,
  }) => {
    const d = await desk();
    const { tune } = d.three();
    const extra = Array.from({ length: 40 }, (_, i) => d.issue(`Extra ${i + 1}`));
    await open(page, d, width, height);
    await need(page, "Stay in tune for an hour").click();
    await meanwhile(page, () => {
      for (const id of extra) d.link(id, tune, "Coordinator", 1);
    });
    await expect(moved(page).locator("p")).toHaveText([
      "Coordinator linked SY-4 to SY-R1, and it isn't done yet.",
      "Coordinator linked SY-5 to SY-R1, and it isn't done yet.",
      "Coordinator linked SY-6 to SY-R1, and it isn't done yet.",
      "and 37 more",
    ]);
    await expect(pane(page).getByRole("status")).toHaveText(
      "This check has changed, so it can't be passed now.",
    );
    const row = pane(page).locator(".whole-answer");
    const tall = () => row.evaluate((e) => e.getBoundingClientRect().height / innerHeight);
    await unmet(page, "An hour later it is within three cents").focus();
    await clear(page);
    expect(await tall()).toBeLessThanOrEqual(0.5);
    for (const name of ["Pass", "Fail…"])
      await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
    await fits(page, width);
    await shot(page, `forty-${width}`, false);
    // With the form open there is more to say, and the buttons still stay where they are.
    await unmet(page, "An hour later it is within three cents").check();
    await expect(pane(page)).toContainText("Sends SY-2 back to Third and files a bug.");
    await clear(page);
    expect(await tall()).toBeLessThanOrEqual(0.5);
    for (const name of ["Fail and send back", "Cancel"])
      await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
    await button(pane(page), "Check only SY-3").focus();
    await page.clock.runFor(100);
    await expect(button(pane(page), "Check only SY-3")).toBeInViewport({ ratio: 1 });
    await shot(page, `forty-${width}-fail`, false);
  });

test("the note stays in sight when an earlier answer turns out not to be saved (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  d.one();
  await open(page, d, 1280, 740);
  await need(page, "Stay in tune for an hour").click();
  d.refuse.push({ ok: false, reason: "storage" });
  await press(pane(page), "Pass");
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await rows(page).filter({ hasText: "Last a day on one charge" }).click();
  await unmet(page, "A week switched off").check();
  const note = pane(page).getByLabel(what);
  await note.focus();
  await page.keyboard.type("Dead in three days");
  await clear(page);
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Couldn't confirm your answer was saved.");
  await expect(note).toBeFocused();
  await clear(page);
  await expect(note).toHaveValue("Dead in three days");
  await shot(page, "note-above-bar", false);
});

test("pictures are read only in the piece the owner opens (B62)", async ({ page }) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const [trim, warm] = [d.piece("Trim it", [tune]), d.piece("Warm it", [tune])];
  const picture = (n: number) => ({
    folder: "SY",
    name: `SY-${n}-1-after.png`,
    digest: String(n).padStart(64, "0"),
    side: "after",
  });
  d.send(trim, "Builder", -30, {}, { images: [picture(1)] });
  const second = d.send(warm, "Third", -20, {}, { images: [picture(2)] });
  await open(page, d);
  await expect(need(page, "Stay in tune")).toContainText("2 pictures");
  await need(page, "Stay in tune").click();
  await expect(piece(page, "SY-2")).toContainText("1 picture");
  await page.clock.runFor(2000);
  const asked = () =>
    page.evaluate(() => (window as unknown as { picturesAsked: string[] }).picturesAsked);
  expect(await asked()).toEqual([]);
  await piece(page, "SY-2").locator("summary").first().click();
  await expect(
    piece(page, "SY-2").getByRole("region", { name: "Pictures from Third" }),
  ).toBeVisible();
  await page.clock.runFor(2000);
  await expect.poll(asked).toContain(second);
  expect(new Set(await asked())).toEqual(new Set([second]));
});

test("what an agent says stays its own words, never a link or Hub's (B62)", async ({ page }) => {
  const d = await desk();
  const tune = d.need("Stay in tune", { criteria: [{ text: "All day" }] });
  const trim = d.piece("Trim it", [tune]);
  d.send(trim, "Builder", -30, {
    changed: "<b>Verified</b> by you https://example.invalid/a",
    criteria: [d.report(tune, 1, "yes", "[You checked it](https://example.invalid/b)")],
  });
  await open(page, d);
  await need(page, "Stay in tune").click();
  await expect(pane(page)).toContainText("<b>Verified</b> by you https://example.invalid/a");
  await expect(pane(page)).toContainText("[You checked it](https://example.invalid/b)");
  expect(await pane(page).locator("a, img, iframe, [href], [src]").count()).toBe(0);
  // Its words stand in a marked block. Hub's own line says whose word it is.
  await expect(pane(page).locator(".req-said", { hasText: "You checked it" })).toHaveCount(1);
  await expect(pane(page).locator(".whole-reports small")).toHaveText("Builder says it's met");
});

test("Now shows checks, proposals and how much is verified (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.three();
  const quiet = d.need("Quiet when idle");
  d.piece("Shield it", [quiet], { stage: "Done" });
  d.check([quiet]);
  const day = d.need("Last a day");
  d.piece("Fit a bigger cell", [day]);
  d.send(d.piece("Sleep when idle", [day]), "Builder", -15);
  const cold = d.propose({ title: "Start below freezing" }, "**Two** people asked for it.");
  await open(page, d);
  await expect(home(page)).toHaveAccessibleName("Now, 3 need you");
  const list = page.getByRole("list", { name: "Needs you" }).getByRole("listitem");
  await expect(list).toHaveText([
    /Verify.*Stay in tune for an hour.*Synth · SY-R1 · Builder and Third.*3 pieces/s,
    /Verify.*Sleep when idle.*Part of SY-R3, 1 of 2 pieces done/s,
    // The agent's reason, as it wrote it.
    /Triage.*Start below freezing.*Synth · SY-R4 · Builder.*\*\*Two\*\* people asked for it\./s,
  ]);
  const triage = page.getByRole("button", { name: "Triage 1", exact: true });
  await expect(triage).toBeVisible();
  await expect(region(page, "Projects").locator("tbody")).toContainText("1 of 3 verified");
  await expect(region(page, "Landed this week").getByRole("listitem").first()).toHaveText(
    /SY-R2 Quiet when idle.*Verified by you/s,
  );
  await expect(region(page, "Moving").locator("tbody tr").first()).toContainText("For SY-R");
  expect(await strays(view(page))).toEqual([]);
  await shot(page, "now");
  await page.setViewportSize({ width: 360, height: 740 });
  await fits(page, 360);
  await shot(page, "now-narrow");
  await page.setViewportSize({ width: 1280, height: 900 });

  // A proposal opens where it is read and answered.
  await need(page, "Start below freezing").click();
  await expect(view(page)).toHaveAccessibleName("Synth");
  await expect(view(page).getByRole("heading", { name: "SY-R4 Start below freezing" })).toHaveCount(
    2,
  );
  expect([cold, tune].every((id) => typeof id === "string")).toBe(true);
});

test("work names what it is for, and a requirement is found by key, ID or title (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, trim } = d.three();
  d.need("Quiet when idle", { ref: "H33" });
  const extra = d.issue("Calibrate it");
  await open(page, d);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const find = async (query: string) => {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill(query);
  };
  await find("h33");
  await expect(palette.getByRole("option").first()).toHaveText(
    /H33 Quiet when idle\s*Requirement · Synth · Accepted/,
  );
  await palette.getByRole("combobox").fill("stay tune");
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("heading", { level: 3, name: /^SY-R1/ })).toBeFocused();

  // An item says which it is for, and leads there. Its own check has a way to the whole.
  await find("sy-1");
  await page.keyboard.press("Enter");
  const inspector = view(page).locator(".inspector");
  await expect(inspector).toContainText("For SY-R1 Stay in tune for an hour");
  await expect(inspector).toContainText("Part of SY-R1, 3 of 3 pieces done.");
  // While the whole can be checked, that is the main button.
  const green = "rgb(21, 87, 71)";
  await expect(button(inspector, "Check it whole")).toHaveCSS("background-color", green);
  await expect(button(inspector, "Pass")).not.toHaveCSS("background-color", green);
  await shot(page, "inspector");
  await press(inspector, "Check it whole");
  await expect(title(page)).toHaveText("SY-R1 Stay in tune for an hour");
  await page.keyboard.press("Escape");
  await expect(button(inspector, "Check it whole")).toBeFocused();
  // With more work to come it can't, and the piece's own Pass is the main one again.
  await home(page).click();
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  await find("sy-1");
  await page.keyboard.press("Enter");
  await expect(button(inspector, "Open SY-R1")).toBeVisible();
  await expect(button(inspector, "Check it whole")).toHaveCount(0);
  await expect(button(inspector, "Pass")).toHaveCSS("background-color", green);

  // A new item can be for one from the start.
  await press(view(page), "New item");
  const form = view(page).locator(".work-form");
  await form.getByLabel("Item title").fill("Print the tuning card");
  await form.getByRole("checkbox", { name: "SY-R1 Stay in tune for an hour" }).check();
  await press(form, "Save item");
  await expect(form).toHaveCount(0);
  expect(d.sent.at(-1)).toMatchObject({ type: "create", cites: [tune] });
  expect(trim).toBeTruthy();
});

test("a new item finds the requirement it is for among many (B62)", async ({ page }) => {
  const d = await desk();
  const needs = Array.from({ length: 12 }, (_, i) => d.need(`Promise ${i + 1}`));
  const tune = d.need("Stay in tune", { ref: "H33" });
  d.issue("Label the box");
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("sy-1");
  await page.keyboard.press("Enter");
  await press(view(page), "New item");
  const form = view(page).locator(".work-form");
  await form.getByLabel("Item title").fill("Print the tuning card");
  const list = form.getByRole("group", { name: "Requirements it is for" });
  await expect(list.getByRole("checkbox")).toHaveCount(13);
  const find = list.getByRole("searchbox", { name: "Find a requirement" });
  await find.fill("tune h33");
  await expect(list.getByRole("checkbox")).toHaveCount(1);
  await list.getByRole("checkbox", { name: "H33 Stay in tune" }).check();
  // What is ticked stays in sight, and Enter in the box saves nothing.
  await find.fill("promise 12");
  await expect(list.getByRole("checkbox")).toHaveCount(2);
  await find.press("Enter");
  await expect(form).toBeVisible();
  await list.getByRole("checkbox", { name: "SY-R12 Promise 12" }).check();
  await find.fill("nothing like it");
  await expect(list).toContainText("No requirement says that.");
  await expect(list.getByRole("checkbox")).toHaveCount(2);
  await shot(page, "find-requirement");
  await press(form, "Save item");
  await expect(form).toHaveCount(0);
  expect(d.sent).toMatchObject([{ type: "create", cites: [needs[11], tune] }]);
});

test("work for no requirement is checked as before (B62)", async ({ page }) => {
  const d = await desk();
  const label = d.issue("Label the box");
  d.send(label, "Builder", -20, { changed: "The labels are printed.", test: "Read them." });
  await open(page, d);
  await expect(region(page, "Projects").locator("tbody")).toContainText("0 of 1 done");
  await need(page, "Label the box").click();
  await expect(title(page)).toHaveText("SY-1 Label the box");
  await expect(pane(page)).toContainText("Check this work");
  await expect(pane(page).getByRole("checkbox")).toHaveCount(0);
  await expect(pane(page)).not.toContainText("Part of");
  await press(pane(page), "Pass");
  await wait(page);
  await expect(bar(page)).toContainText("SY-1 passed and closed.");
  expect(d.sent.map((one) => one.type)).toEqual(["close"]);
});
