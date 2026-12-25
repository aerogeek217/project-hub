import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { WorkInput } from "../packages/contracts/work";
import { lineOf, openAgent, overview } from "./fixtures/agents";
import { grow } from "./fixtures/grow";
import { bar as foot, moreAbout, openRow, pane, row, rows, title, waits } from "./fixtures/inbox";
import {
  expectNeedYou,
  fold,
  goTo,
  issue,
  moreFields,
  newTask,
  openPart,
  openProject,
  ready,
  view,
} from "./fixtures/nav";
import { suggests } from "./fixtures/suggests";
import type { WholeCheckDesk } from "./fixtures/whole-check-desk";

/* Checking a whole requirement, and requirements on the Inbox and elsewhere (B62). A stubbed desktop
   answers by the rules every write follows, on a synthetic project. */
const at = new Date(2026, 11, 22, 12);
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox", exact: true });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** What says yes, for one issue or for several that close with it. */
const approve = /^Approve and (close( both| all \d+)?|mark as met)$/;
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const press = (scope: Locator, name: string | RegExp) => button(scope, name).click();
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
  pane(page).getByRole("region", { name: "What changed since you read this" });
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
/** How many pixels of what has the focus are out of its scrolling pane, or behind the bar over that. */
const hidden = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return "Nothing has the focus";
    const { top, bottom } = e.getBoundingClientRect();
    const box = e.closest(".ip-scroll")?.getBoundingClientRect();
    let edge = Math.min(innerHeight, box?.bottom ?? innerHeight);
    for (const over of document.querySelectorAll(".answer"))
      edge = Math.min(edge, over.getBoundingClientRect().top);
    return Math.max(0, Math.ceil((box?.top ?? 0) - top), Math.ceil(bottom - edge));
  });
/** The whole of what has the focus is in sight, once the page has had a frame, which the clock gives it. */
const clear = (page: Page) =>
  expect
    .poll(async () => {
      await page.clock.runFor(20);
      return hidden(page);
    })
    .toBe(0);
const scrolled = (page: Page) => page.locator(".ip-scroll").evaluate((e) => e.scrollTop);

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/whole-check-desk")>(
    fileURLToPath(new URL("./fixtures/whole-check-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.WholeCheckDesk(at);
}
/** Opens the Inbox, with a desktop that keeps the project in the fixture and has no picture to show. */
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
  await ready(page);
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
/** Lets an answer's five seconds pass. */
async function wait(page: Page) {
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5000);
}

test("the owner passes a requirement made of three pieces with one answer (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, checks } = d.three();
  await open(page, d);
  await expectNeedYou(page, 1);
  await openRow(page, "Stay in tune for an hour");
  await expect(rows(page)).toHaveCount(1);
  await expect(title(page)).toHaveText("Stay in tune for an hour");
  await expect(button(pane(page), "SY-R1")).toBeVisible();
  await expect(pane(page)).toContainText(
    "A finished requirement to check, with 3 issues from Builder and Third.",
  );
  await expect(pane(page)).toContainText("It holds its pitch from a cold start");
  // Each criterion with what the agents say of it, as their word. Nothing is ticked for the owner.
  await expect(pane(page).locator(".whole-criteria > li")).toHaveText([
    /A cold start settles within two minutes.*Builder says it's met \(SY-1\).*Settled after 80 seconds/s,
    /An hour later it is within three cents.*Third says it's met \(SY-2\).*Two cents after an hour/s,
    /Battery and mains sound the same.*Third didn't test this/s,
  ]);
  await expect(pane(page).getByRole("checkbox")).toHaveCount(3);
  await expect(pane(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "three");

  // Each piece folds with its own words, credited to whoever sent it.
  await expect(pane(page)).not.toContainText("Leave it on for an hour");
  await piece(page, "SY-2").locator("summary").first().click();
  await expect(piece(page, "SY-2")).toContainText("Warm up in the box, from Third");
  await expect(piece(page, "SY-2")).toContainText("The heater holds 40 degrees.");
  await expect(piece(page, "SY-2")).toContainText("Leave it on for an hour and play an A.");
  await shot(page, "three-open");

  await press(pane(page), approve);
  await expect(bar(page)).toContainText(
    "You checked SY-R1, and it's met. Hub saves this in 5 seconds.",
  );
  await expect(waits(page)).toHaveText("Empty");
  await press(bar(page), "Undo");
  await expect(button(pane(page), approve)).toBeEnabled();
  await page.clock.runFor(6000);
  expect(d.sent).toEqual([]);
  // What was unfolded stays so.
  await expect(piece(page, "SY-2")).toContainText("The heater holds 40 degrees.");

  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText(
    "You checked SY-R1, and it's met. SY-1, SY-2 and SY-3 are closed.",
  );
  await expect(inbox(page)).toContainText("You've answered everything");
  expect(d.sent).toEqual([
    {
      type: "verify",
      requests: checks,
      requirements: [expect.objectContaining({ id: tune, met: true })],
    },
  ]);

  // The desktop wrote it a minute later than it is here, so let that pass.
  await page.clock.runFor(90_000);
  await openProject(page);
  await expect(await openPart(page, "Requirements")).toContainText("1 of 1 met");
  // They checked all of it, so Agents has nothing to look at.
  await overview(page);
  await expect(lineOf(page, "Closed without your check")).toHaveCount(0);
});

test("one piece stands open, and Pass is in reach without scrolling (B62)", async ({ page }) => {
  const d = await desk();
  d.one();
  await open(page, d, 1280, 620);
  await openRow(page, "Last a day on one charge");
  await expect(title(page)).toHaveText("Last a day on one charge");
  await expect(pane(page)).toContainText("It sleeps after five minutes without a key.");
  await expect(pane(page)).toContainText("Leave it alone for five minutes, then press a key.");
  await expect(pane(page).locator("details.whole-piece")).toHaveCount(0);
  // An agent saying that it isn't met is its word too, and ticks nothing.
  await expect(pane(page)).toContainText("Builder says it isn't met");
  await expect(pane(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(pane(page)).toContainText(/Done earlier.*SY-1 Fit a bigger cell/s);
  for (const name of [approve, "Approve, close and add follow-ups…", "Send back to fix…"])
    await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
  await shot(page, "one", false);
  // It stays there while the owner reads on.
  await pane(page).getByText("More about this").scrollIntoViewIfNeeded();
  await expect(button(pane(page), approve)).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "one-whole");
});

test("after one requirement the next comes up with its own check (B62)", async ({ page }) => {
  const d = await desk();
  d.three();
  d.one();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  await press(pane(page), approve);
  await wait(page);
  await expect(title(page)).toHaveText("Last a day on one charge");
  await expect(unmet(page, "Eight hours of play")).toBeVisible();
  await expect(pane(page)).toContainText("It sleeps after five minutes without a key.");
  await expect(rows(page)).toBeFocused();
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R2, and it's met.");
  expect(d.sent.map((one) => one.type)).toEqual(["verify", "verify"]);
});

test("the owner says what isn't met, and only the piece it is about goes back (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, checks } = d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  // With nothing ticked, Send back… leads to the first box and can't be sent yet.
  await press(pane(page), "Send back to fix…");
  await expect(unmet(page, "A cold start settles within two minutes")).toBeFocused();
  await expect(pane(page)).toContainText("Tick what isn't met.");
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await press(pane(page), "Cancel");
  await expect(button(pane(page), "Send back to fix…")).toBeFocused();

  // Ticking a box is enough by itself. The piece whose evidence covers it is ticked already.
  await unmet(page, "An hour later it is within three cents").check();
  await expect(goesBack(page).getByRole("checkbox")).toHaveCount(3);
  const back = (key: string) => goesBack(page).getByRole("checkbox", { name: key });
  await expect(back("SY-1")).not.toBeChecked();
  await expect(back("SY-2")).toBeChecked();
  await expect(back("SY-3")).not.toBeChecked();
  await expect(pane(page)).toContainText(
    "SY-2 goes back to Third, and Hub adds a bug for it. SY-1 and SY-3 are approved.",
  );
  await expect(pane(page).getByLabel("Bug title")).toHaveValue(
    "Not met: An hour later it is within three cents",
  );
  await expect(button(pane(page), approve)).toHaveCount(0);
  // Enter on a box is no answer.
  await back("SY-3").focus();
  await page.keyboard.press("Enter");
  await expect(back("SY-3")).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(back("SY-3")).toBeChecked();
  await expect(pane(page)).toContainText("SY-2 and SY-3 go back, and Hub adds a bug for them.");
  await pane(page).getByLabel(what).fill("It was flat after an hour");
  await expect(pane(page).getByLabel("Bug title")).toHaveValue("It was flat after an hour");
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "fail");

  await press(pane(page), "Send back");
  await expect(bar(page)).toContainText(
    "You checked SY-R1, and it isn't met. Hub saves this in 5 seconds.",
  );
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "You checked SY-R1, and it isn't met. SY-2 and SY-3 are back to be worked on, with bug SY-4. SY-1 is closed.",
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
  await expect(issue(page).locator("h2")).toHaveText("It was flat after an hour");
});

test("text that changes while the owner reads is said, shown on request, and loses nothing (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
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
  await expect(title(page)).toHaveText("Stay in tune for an hour");
  await expect(note).toBeFocused();
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await shot(page, "moved");

  await press(pane(page), "Show what changed");
  await expect(changed(page).getByRole("heading")).toBeFocused();
  await expect(changed(page).getByRole("heading")).toBeInViewport();
  await expect(changed(page)).toContainText(
    /Criterion 2.*Before.*An hour later it is within three cents.*Now.*Two hours later it is within three cents/s,
  );
  await expect(title(page)).toHaveText("Stay in tune for two hours");
  await expect(pane(page)).toContainText("Third says the earlier text is met");
  // The differences stand once. The sentence about the work stays without a list of its own.
  await expect(pane(page)).toContainText(
    "You changed this after SY-1, SY-2 and SY-3 were finished",
  );
  await expect(pane(page).getByText("What you changed", { exact: true })).toHaveCount(0);
  await expect(unmet(page, "Battery and mains sound the same")).toBeChecked();
  await expect(note).toHaveValue("Mains hums");
  await shot(page, "moved-shown");
  await press(pane(page), "Send back");
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it isn't met.");
});

test("an answer to text that moved is refused, says why, and is ready to give again (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  await press(pane(page), "Approve, close and add follow-ups…");
  const ups = pane(page).getByLabel("Follow-ups, one per line");
  await expect(ups).toBeFocused();
  await ups.fill("Print the tuning card");
  await press(pane(page), "Approve, close and add follow-up");
  await expect(bar(page)).toContainText(
    "You checked SY-R1, and it's met. Hub saves this in 5 seconds.",
  );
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
  await press(pane(page), "Approve, close and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
  await expect(bar(page)).toContainText("1 follow-up added.");
});

test("a lost reply says so, and the answer is made once (B62)", async ({ page }) => {
  const d = await desk();
  d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  // Refused by the disk first, so nothing was written and the owner sends it again.
  d.refuse.push({ ok: false, reason: "storage" });
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText(
    "Hub couldn't confirm that your approval was saved. It's still here, so try again.",
  );
  await expect(button(pane(page), approve)).toBeEnabled();
  // Written this time, but the answer to it is lost: Hub looks before it says anything.
  d.lost = 1;
  await press(bar(page), "Try again");
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
  expect(d.sent).toHaveLength(1);
});

test("an agent's late link holds back the whole, and each piece can still be checked (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.three();
  const extra = d.issue("Calibrate it");
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  await button(pane(page), approve).focus();
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  // The pane keeps the whole. The list asks about each piece, and says what it is part of.
  await expect(moved(page)).toHaveText("Coordinator linked SY-4 to SY-R1, and it isn't done yet.");
  await expect(pane(page).getByRole("status")).toHaveText(
    "This check has changed, so it can't be approved now.",
  );
  await expect(button(pane(page), approve)).toBeDisabled();
  // The button that does nothing says why.
  await expect(button(pane(page), approve)).toHaveAccessibleDescription(
    /^Coordinator linked SY-4 to SY-R1, and it isn't done yet\./,
  );
  await expect(button(pane(page), "Send back to fix…")).toBeEnabled();
  // The owner was on Pass. The focus stays there, and a press does nothing.
  await expect(button(pane(page), approve)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);
  expect(await strays(inbox(page))).toEqual([]);
  await shot(page, "held-back");
  await press(pane(page), "Check only SY-2");
  await expect(title(page)).toHaveText("Warm up in the box");
  await expect(pane(page)).toContainText("Part of SY-R1, 3 of 4 issues built.");
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You approved SY-2. It's closed now.");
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
  await openRow(page, "Shield it");
  await expect(pane(page)).toContainText("Part of SY-R1, 1 of 2 issues built.");
  await press(pane(page), "Send back to fix…");
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("It hums");
  await meanwhile(page, () => d.send(ground, "Third", 1));
  // The row is the whole now. The form, its text and the focus are where they were.
  await expect(rows(page)).toContainText("Quiet when idle");
  await expect(title(page)).toHaveText("Shield it");
  await expect(note).toBeFocused();
  await expect(note).toHaveValue("It hums");
  await expect(pane(page)).toContainText("Part of SY-R1, 2 of 2 issues built.");
  await shot(page, "piece-of-whole");
  await press(pane(page), "Check all of it");
  await expect(title(page)).toHaveText("Quiet when idle");
  // With one criterion, that is what fails. What they wrote came along.
  await press(pane(page), "Send back to fix…");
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
    await openRow(page, "Quiet when idle");
    await button(pane(page), "Send back to fix…").dblclick();
    const note = pane(page).getByLabel(what);
    await expect(note).toBeFocused();
    await page.keyboard.type("It hums.");
    await expect(note).toHaveValue("It hums.");
    await button(pane(page), "Cancel").dblclick();
    await expect(note).toHaveCount(0);
    await expect(button(pane(page), approve)).toBeVisible();
    expect(d.sent).toEqual([]);
  });

test("a new round while the owner is on the last one is said, and only their note is kept (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { sleep } = d.one();
  await open(page, d);
  await openRow(page, "Last a day on one charge");
  await unmet(page, "A week switched off").check();
  await pane(page).getByLabel(what).fill("Dead in three days");
  await meanwhile(page, () => d.send(sleep, "Builder", 1, { changed: "It sleeps deeper." }));
  await expect(pane(page)).toContainText("Builder finished SY-2 again. Your note is kept.");
  // What they were writing stays under their hands, and answers nothing any more (B141).
  await expect(pane(page).getByLabel(what)).toBeFocused();
  await expect(button(pane(page), "Send back")).toHaveAttribute("aria-disabled", "true");
  await press(pane(page), "Show it");
  await expect(pane(page)).toContainText("It sleeps deeper.");
  // The tick was about the round before. What they wrote waits in the form.
  await expect(changed(page)).toContainText(
    "What you ticked is cleared, since it was about something that changed. What you wrote is kept.",
  );
  await expect(unmet(page, "A week switched off")).not.toBeChecked();
  await press(pane(page), "Send back to fix…");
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
  await openRow(page, "Last a day on one charge");
  await unmet(page, "A week switched off").check();
  await pane(page).getByLabel(what).fill("Dead in three days");
  await openRow(page, "Stay in tune for an hour");
  await expect(title(page)).toHaveText("Stay in tune for an hour");
  await meanwhile(page, () => d.send(sleep, "Builder", 1, { changed: "It sleeps deeper." }));
  await openRow(page, "Last a day on one charge");
  await expect(changed(page)).toContainText("Builder finished SY-5 again.");
  await expect(changed(page)).toContainText("What you ticked is cleared");
  await expect(unmet(page, "A week switched off")).not.toBeChecked();
  await expect(button(pane(page), approve)).toBeEnabled();
  await press(pane(page), "Send back to fix…");
  await expect(pane(page).getByLabel(what)).toHaveValue("Dead in three days");
});

test("what the owner ticked goes along when the first requirement leaves the check (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, quiet, extra } = d.shared();
  await open(page, d);
  await openRow(page, "Stay in tune and 1 more");
  await press(pane(page), "Send back to fix…");
  await unmet(page, "Quiet when idle").check();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  await expect(moved(page)).toHaveText("Coordinator linked SY-2 to SY-R1, and it isn't done yet.");
  // An agent's link keeps nobody from a Fail, and the page says what that leaves.
  await expect(button(pane(page), "Send back")).toBeEnabled();
  await expect(pane(page)).toContainText("SY-1 goes back to Builder, and Hub adds a bug for it.");
  await press(pane(page), "Show what changed");
  await expect(title(page)).toHaveText("Quiet when idle");
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("It hums");
  await press(pane(page), "Send back");
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R2, and it isn't met.");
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
  await openRow(page, "Stay in tune");
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("Flat, and it hums");
  await meanwhile(page, () => d.unlink(trim, quiet));
  await expect(moved(page)).toHaveText("SY-1 isn't part of SY-R2 any more.");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("Some of what you ticked is with SY-R2 now.");
  await expect(unmet(page, "All day")).toBeChecked();
  await expect(note).toHaveValue("Flat, and it hums");
  await openRow(page, "Quiet when idle");
  await expect(changed(page)).toContainText("What you wrote is with SY-R1 now.");
  await expect(unmet(page, "No hum")).toBeChecked();
  await expect(note).toHaveValue("");
  expect(await strays(pane(page))).toEqual([]);
  // Words of its own take the place of the line, which stays where it is until they are done here.
  await note.fill("It hums");
  await expect(changed(page)).toContainText("What you wrote is with SY-R1 now.");
  await openRow(page, "Stay in tune");
  await expect(note).toHaveValue("Flat, and it hums");
  await openRow(page, "Quiet when idle");
  await expect(note).toHaveValue("It hums");
  await expect(pane(page)).not.toContainText(/(ticked|wrote) is with/);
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
  await openRow(page, "Stay in tune");
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  const note = pane(page).getByLabel("What went wrong");
  await note.fill("Flat, and it hums");
  // The five seconds go by only as the test says.
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await press(pane(page), "Add a bug");
  await expect(bar(page)).toContainText(
    "You checked SY-R1 and SY-R2, and they aren't met. Hub saves this in 5 seconds.",
  );
  d.unlink(trim, quiet);
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(4500);
  // The half it was sent for isn't asked about again while the answer is on its way.
  await expect(row(page, "Stay in tune")).toHaveCount(0);
  await press(bar(page), "Undo");
  await expect(title(page)).toHaveText("Stay in tune");
  await expect(changed(page)).toContainText("Some of what you ticked is with SY-R2 now.");
  await expect(unmet(page, "All day")).toBeChecked();
  await note.fill("Flat, and it hums a lot");
  await openRow(page, "Quiet when idle");
  await expect(unmet(page, "No hum")).toBeChecked();
  await expect(changed(page)).toContainText("What you wrote is with SY-R1 now.");
  await openRow(page, "Stay in tune");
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
  await openRow(page, "Stay in tune");
  await unmet(page, "All day").check();
  await unmet(page, "No hum").check();
  await pane(page).getByLabel("What went wrong").fill("Flat, and it hums");
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await press(pane(page), "Add a bug");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  d.unlink(trim, quiet);
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(4500);
  await expect(row(page, "Stay in tune")).toHaveCount(0);
  d.refuse.push({ ok: false, reason: "storage" });
  await page.clock.runFor(1000);
  await expect(bar(page)).toContainText(
    "Hub couldn't confirm that your answer was saved. It's still here, so try again.",
  );
  // It is theirs to say again, so nothing waits for the first letter typed here.
  await openRow(page, "Stay in tune");
  await expect(unmet(page, "No hum")).toHaveCount(0);
  await expect(changed(page)).toContainText("Some of what you ticked is with SY-R2 now.");
  await expect(unmet(page, "All day")).toBeChecked();
  await openRow(page, "Quiet when idle");
  await expect(unmet(page, "No hum")).toBeChecked();
});

test("nothing fails that the owner didn't say, when what they ticked leaves the check (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, quiet, extra } = d.shared();
  await open(page, d);
  await openRow(page, "Stay in tune and 1 more");
  await press(pane(page), "Send back to fix…");
  await unmet(page, "Quiet when idle").check();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await meanwhile(page, () => d.link(extra, quiet, "Coordinator", 1));
  await press(pane(page), "Show what changed");
  await expect(title(page)).toHaveText("Stay in tune");
  // The form is closed, or it would be about the requirement that is left.
  await expect(pane(page).getByLabel("What went wrong")).toHaveCount(0);
  await expect(changed(page)).toContainText(
    "What you ticked is cleared, since it was about something that changed. What you wrote is kept.",
  );
  await shot(page, "cleared");
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
  expect(d.sent).toMatchObject([{ type: "verify", requirements: [{ id: tune, met: true }] }]);
});

test("a whole answered right after one of its pieces waits for that, and says so (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { checks } = d.three();
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("sy-1");
  await page.keyboard.press("Enter");
  await fold(page, "Questions and checks");
  const inspector = issue(page);
  await press(inspector, approve);
  await expect(bar(page)).toContainText("You approved SY-1. Hub saves this in 5 seconds.");
  await press(inspector, "Check all of it");
  await expect(title(page)).toHaveText("Stay in tune for an hour");
  await press(pane(page), approve);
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
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
  expect(d.sent).toMatchObject([{ type: "close" }, { type: "verify", requests: checks.slice(1) }]);
});

test("what goes out with a piece isn't in its whole, until the owner takes it back (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("sy-1");
  await page.keyboard.press("Enter");
  await fold(page, "Questions and checks");
  const inspector = issue(page);
  const ups = (scope: Locator) => scope.getByRole("textbox", { name: "Follow-ups, one per line" });
  await press(inspector, "Approve, close and add follow-ups…");
  await ups(inspector).fill("Sand the edge");
  await press(inspector, "Approve, close and add follow-up");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await press(inspector, "Check all of it");
  await press(pane(page), "Approve, close and add follow-ups…");
  await expect(ups(pane(page))).toHaveValue("");
  // Taken back, it is theirs again, on the page they are on.
  await press(bar(page), "Undo");
  await expect(ups(pane(page))).toHaveValue("Sand the edge");
  await press(pane(page), "Approve, close and add follow-up");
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
  await openRow(page, "Stay in tune for an hour");
  await meanwhile(page, () => d.unlink(log, tune));
  await expect(moved(page)).toHaveText("SY-3 isn't part of SY-R1 any more.");
  await expect(button(pane(page), approve)).toBeDisabled();
  await expect(button(pane(page), "Send back to fix…")).toBeDisabled();
  await expect(button(pane(page), "Check only SY-3")).toBeVisible();
  await press(pane(page), "Show what changed");
  await expect(piece(page, "SY-2")).toBeVisible();
  await expect(piece(page, "SY-3")).toHaveCount(0);
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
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
  await openRow(page, "Stay in tune");
  await meanwhile(page, () => d.move(bug, "Doing", 1));
  await expect(moved(page)).toHaveText("SY-R1 also needs SY-2, which isn't done yet.");
  await expect(button(pane(page), approve)).toBeDisabled();
  await press(pane(page), "Show what changed");
  await expect(pane(page).locator(".whole-moved")).toHaveCount(0);
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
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
  await openRow(page, "Stay in tune");
  const bugs = pane(page).getByRole("group", { name: "Bugs from your last check" });
  await expect(bugs).toContainText("SY-2 It drifts: fixed");
  await meanwhile(page, () => d.move(bug, "Doing", 1));
  // It stays as they read it, and a Pass waits until they have seen what it closes now.
  await expect(moved(page)).toHaveText("SY-2 is open again.");
  await expect(bugs).toContainText("SY-2 It drifts: fixed");
  await expect(button(pane(page), approve)).toBeDisabled();
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("SY-2 is open again.");
  await expect(bugs.getByRole("checkbox", { name: /^Close SY-2 too/ })).toBeChecked();
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
  expect(d.sent).toMatchObject([{ type: "verify", closes: [bug] }]);
});

test("a correction and a proposed change are said, and stop nothing (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  await expect(moved(page)).toHaveCount(0);
  await meanwhile(page, () => d.correct(tune, { title: "Stays in tune for an hour" }));
  await expect(moved(page)).toHaveText("You corrected the wording of SY-R1.");
  await expect(pane(page).getByRole("status")).toHaveText("This check has changed.");
  await expect(button(pane(page), approve)).toBeEnabled();
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText(
    /Title.*Before.*Stay in tune for an hour.*Now.*Stays in tune for an hour/s,
  );
  await meanwhile(page, () => d.propose({ title: "Stay in tune all day" }, "Asked for", tune, 2));
  await expect(moved(page)).toHaveText("Builder suggested a change to SY-R1.");
  await expect(button(pane(page), approve)).toBeEnabled();
  await press(pane(page), "Show what changed");
  const proposal = pane(page).locator(".whole-proposal");
  await expect(proposal).toContainText(
    "Builder suggested a change to this. What you check is the text you see here.",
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
  await openRow(page, "Last a day on one charge");
  const doubt = pane(page).locator(".whole-doubt");
  await expect(doubt).toHaveText("Builder says criterion 2 isn't met.");
  await expect(button(pane(page), approve)).toHaveAccessibleDescription(
    "Builder says criterion 2 isn't met. If you approve, SY-R2 is met and SY-5 is done.",
  );
  // By its weight and in words, since color alone says nothing to some.
  const says = (text: string) => pane(page).locator(".whole-reports small", { hasText: text });
  const weight = (one: Locator) => one.evaluate((e) => Number(getComputedStyle(e).fontWeight));
  await expect(says("says it isn't met")).toContainText("Builder says it isn't met");
  expect(await weight(says("says it isn't met"))).toBeGreaterThan(
    await weight(says("says it's met")),
  );
  await shot(page, "doubt");
  await openRow(page, "Stay in tune for an hour");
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
  await openRow(page, "Stay in tune");
  // What the owner never saw is said before they answer. All of it is in the fold.
  await expect(
    pane(page).getByRole("list", { name: "Done earlier" }).getByRole("listitem"),
  ).toHaveText(["SY-1 was done earlier. Closed by Coordinator, not checked by you."]);
  await moreAbout(page);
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
  await openRow(page, "Stay in tune");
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
  await expect(button(pane(page), approve)).toHaveAttribute("aria-disabled", "true");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText("Coordinator closed SY-1 again.");
  await expect(pane(page)).toContainText("Third says it isn't met");
  await expect(moved(page)).toHaveCount(0);
  await expect(button(pane(page), approve)).toHaveAttribute("aria-disabled", "false");
  expect(d.sent).toEqual([]);
});

test("a problem reported on a piece is read before the Pass that would close it (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, trim, warm } = d.three();
  await open(page, d);
  await openRow(page, "Stay in tune for an hour");
  // While the Pass waits its five seconds.
  await press(pane(page), approve);
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  d.trouble(warm, "Third");
  await wait(page);
  await expect(bar(page)).toContainText(
    "Third reported a problem with SY-2 in the meantime, so your answer wasn't saved.",
  );
  await expect(button(bar(page), "Try again")).toHaveCount(0);
  await press(bar(page), "Read it again");
  const told = "SY-2: An agent's own issue under it reported failed tests.";
  await expect(pane(page)).toContainText(told);
  await expect(pane(page)).toContainText("What changed since you read this");
  // And while they have it open.
  await meanwhile(page, () => d.trouble(trim, "Builder", 3));
  await expect(moved(page)).toContainText(
    "SY-1: An agent's own issue under it reported failed tests.",
  );
  await expect(pane(page).locator(".req-concerns")).toHaveText(told);
  await expect(button(pane(page), approve)).toHaveAttribute("aria-disabled", "true");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText(
    "SY-1: An agent's own issue under it reported failed tests.",
  );
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You checked SY-R1, and it's met.");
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
  await openRow(page, "Fit the jack");
  await press(pane(page), "Approve, close and add follow-ups…");
  const ups = pane(page).getByLabel("Follow-ups, one per line");
  await ups.fill("Sand the edge");
  await press(pane(page), "Approve, close and add follow-up");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  d.trouble(jack, "Third");
  await wait(page);
  await expect(bar(page)).toContainText(
    "Third reported a problem with SY-1 in the meantime, so your answer wasn't saved. What you wrote is kept.",
  );
  await press(bar(page), "Read it again");
  await expect(changed(page)).toContainText("An agent's own issue under it reported failed tests.");
  await expect(ups).toHaveValue("Sand the edge");
  await shot(page, "problem");
  // Another one arrives under their hands. What they read stays, and so does the focus.
  const add = button(pane(page), "Approve, close and add follow-up");
  await expect(add).toHaveAttribute("aria-disabled", "false");
  await add.focus();
  await meanwhile(page, () => d.trouble(jack, "Builder", 3));
  const news = "Agents' own issues under it reported failed tests.";
  await expect(add).toBeFocused();
  await expect(add).toHaveAccessibleDescription(news);
  await expect(changed(page)).toContainText("An agent's own issue under it reported failed tests.");
  await shot(page, "problem-comes");
  await page.keyboard.press("Enter");
  await expect(bar(page)).not.toContainText("Hub saves this in 5 seconds.");
  await press(pane(page), "Show what changed");
  await expect(changed(page)).toContainText(news);
  await expect(
    changed(page).getByRole("heading", { name: "What changed since you read this" }),
  ).toBeFocused();
  await expect(button(pane(page), "Show what changed")).toHaveCount(0);

  // An item's page doesn't look for news by itself, and the answer finds out all the same.
  await press(pane(page), "SY-1");
  await fold(page, "Questions and checks");
  const item = page.getByRole("region", { name: "Questions and checks" });
  await expect(item).toContainText(news);
  d.trouble(jack, "Fourth", 6);
  await press(item, "Approve, close and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("Fourth reported a problem with SY-1 in the meantime");
  await press(item, "Show what changed");
  await expect(
    item.getByRole("heading", { name: "What changed since you read this" }),
  ).toBeFocused();
  await press(item, "Approve, close and add follow-up");
  await wait(page);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now. 1 follow-up added.");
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
  await openRow(page, "Last a day");
  await press(pane(page), "Send back to fix…");
  await expect(button(pane(page), "Send back")).toBeEnabled();
  await again(button(pane(page), "Send back"));
  await expect(bar(page)).toHaveCount(0);
  await press(pane(page), "Cancel");
  await again(button(pane(page), approve));
  await expect(bar(page)).toHaveCount(0);
  await button(pane(page), approve).dblclick();
  await expect(bar(page)).toContainText(
    "You checked SY-R3, and it's met. Hub saves this in 5 seconds.",
  );
  await again(button(bar(page), "Undo"));
  await expect(bar(page)).toContainText("You checked SY-R3, and it's met.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You checked SY-R3, and it's met.");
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
  await openRow(page, "Stay in tune and 1 more");
  await expect(title(page)).toHaveText("Stay in tune and 1 more");
  for (const key of ["SY-R1", "H33"]) await expect(button(pane(page), key)).toBeVisible();
  await expect(pane(page).getByRole("region", { name: "SY-R1 Stay in tune" })).toBeVisible();
  // What the same work counts toward and this doesn't ask about is said.
  await expect(pane(page)).toContainText("Part of SY-R3, 1 of 2 issues built.");
  // One without criteria has a box of its own, and then a note says what is wrong.
  await unmet(page, "Quiet when idle").check();
  await expect(pane(page)).toContainText("Say what went wrong first.");
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await pane(page).getByLabel("What went wrong").fill("It hums");
  await goesBack(page).getByRole("checkbox", { name: "SY-2" }).check();
  await expect(pane(page)).toContainText("SY-2 goes back to Third, and Hub adds a bug for it.");
  await shot(page, "two-requirements");
  await press(pane(page), "Send back");
  await wait(page);
  await expect(bar(page)).toContainText("You checked H33, and it isn't met.");
  await expect(bar(page)).toContainText("SY-R1 is met.");
});

test("what one check has no room for is said, and has its own way (B62)", async ({ page }) => {
  const d = await desk();
  const many = d.need("Ready to ship", { criteria: [{ text: "Boxed" }] });
  for (let i = 1; i <= 11; i++) d.send(d.piece(`Pack part ${i}`, [many]), "Builder", -60 + i);
  const needs = [1, 2, 3, 4, 5].map((i) => d.need(`Promise ${i}`));
  d.send(d.piece("Do it all", needs), "Third", -10);
  await open(page, d);
  await expect(row(page, "Pack part")).toHaveCount(11);
  await expect(row(page, "doesn't fit")).toHaveCount(0);
  await openRow(page, "Pack part 1");
  // The pane says why each piece is asked about by itself.
  await expect(pane(page)).toContainText(
    "Part of SY-R1, 11 of 11 issues built. That's too much for one check, so each issue has its own.",
  );
  await expect(button(pane(page), approve)).toBeEnabled();
  await rows(page).last().click();
  await expect(title(page)).toHaveText("Promise 1 and 3 more");
  await expect(pane(page)).toContainText(
    "Also part of SY-R6. One check covers up to 4 requirements, so check SY-R6 on its page after this.",
  );
  await shot(page, "no-room");
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText(
    "You checked SY-R2, SY-R3, SY-R4 and SY-R5, and they're met.",
  );
});

test("a whole check works by keyboard at 360 pixels, with the focus always in sight (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  await open(page, d, 360, 740);
  await row(page, "Stay in tune for an hour").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(button(pane(page), approve)).toBeInViewport({ ratio: 1 });
  await fits(page, 360);
  await shot(page, "narrow", false);
  // Every stop on the way to the answer can be seen above it.
  const first = unmet(page, "A cold start settles within two minutes");
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  for (let i = 0; i < 7; i++) {
    await clear(page);
    await page.keyboard.press("Tab");
  }
  await expect(button(pane(page), approve)).toBeFocused();
  await unmet(page, "An hour later it is within three cents").focus();
  await page.keyboard.press("Space");
  await fits(page, 360);
  await pane(page).getByLabel(what).focus();
  await clear(page);
  await page.keyboard.type("Flat");
  await expect(pane(page).getByLabel(what)).toHaveValue("Flat");
  await shot(page, "narrow-fail");
  await button(pane(page), "Send back").focus();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  // A second Enter right after the first would be a double press.
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  // Taken back, it is open again from its title on, and what they said is still there.
  await expect(title(page)).toBeFocused();
  await expect(unmet(page, "An hour later it is within three cents")).toBeChecked();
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
    await openRow(page, "Stay in tune for an hour");
    await unmet(page, "An hour later it is within three cents").check();
    const note = pane(page).getByLabel(what);
    await note.fill("Mains hums");
    const row = pane(page).locator(".whole-answer");
    /** Scrolls the pane until this much of the note stands above the answer, and says where. */
    const above = (pixels: number) =>
      note.evaluate((box, pixels) => {
        const pane = box.closest(".ip-scroll");
        if (!pane) throw Error("Not in the pane");
        const edge = pane.getBoundingClientRect().bottom;
        pane.scrollTop += box.getBoundingClientRect().top - edge + pixels;
        const { left, bottom } = box.getBoundingClientRect();
        // In a high window all of it shows, with nothing to scroll.
        return { x: left + 30, y: Math.min(edge - pixels / 2, bottom - 12) };
      }, pixels);
    const ways: Record<string, () => Promise<void>> = {
      focus: () => note.focus(),
      Tab: async () => {
        await piece(page, "SY-3").locator("summary").first().focus();
        await page.keyboard.press("Tab");
      },
      "the d key": async () => {
        await title(page).focus();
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
          document.querySelector(".ip-scroll")?.scrollTo({ top: 0, behavior: "instant" });
        });
        await go();
        await expect(note).toBeFocused();
        await clear(page);
      });
    // The pane moved after the press and not under it, so no text was selected.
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

test("the answer moves the pane only when it hides what has the focus (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.three();
  const extra = d.issue("Calibrate it");
  await open(page, d, 1280, 740);
  await openRow(page, "Stay in tune for an hour");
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
  for (const name of ["Show what changed", approve, "Send back to fix…"]) {
    await button(pane(page), name).focus();
    await page.clock.runFor(100);
    expect(await scrolled(page), String(name)).toBe(at);
  }
  // The owner scrolls up to read, away from the note they are in. What an agent writes leaves them there.
  await unmet(page, "Battery and mains sound the same").check();
  await pane(page).getByLabel(what).focus();
  await clear(page);
  await page.locator(".ip-scroll").evaluate((e) => e.scrollTo({ top: 0, behavior: "instant" }));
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
  await goTo(page, "Issues");
  await expect(inbox(page)).toHaveCount(0);
  expect(await kept()).toBe("");
});

test("a scroll in the moment the answer grows isn't taken back (B62, W21)", async ({ page }) => {
  const d = await desk();
  d.three();
  await open(page, d, 1280, 740);
  await openRow(page, "Stay in tune for an hour");
  await unmet(page, "Battery and mains sound the same").check();
  await pane(page).getByLabel(what).focus();
  await clear(page);
  await page.clock.runFor(500);
  const left = await grow(page, ".ip-scroll", false);
  expect(left.asked).toBe(1);
  expect(left.is).toBeGreaterThan(left.was);
  expect(await grow(page, ".ip-scroll", true)).toMatchObject({ asked: 1, is: 0 });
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
    await openRow(page, "Stay in tune for an hour");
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
      "This check has changed, so it can't be approved now.",
    );
    const tall = () => foot(page).evaluate((e) => e.getBoundingClientRect().height / innerHeight);
    await unmet(page, "An hour later it is within three cents").focus();
    await clear(page);
    expect(await tall()).toBeLessThanOrEqual(0.5);
    for (const name of [approve, "Send back to fix…"])
      await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
    await fits(page, width);
    await shot(page, `forty-${width}`, false);
    // With the form open there is more to say, and the buttons still stay where they are.
    await unmet(page, "An hour later it is within three cents").check();
    await expect(pane(page)).toContainText("SY-2 goes back to Third, and Hub adds a bug for it.");
    await clear(page);
    expect(await tall()).toBeLessThanOrEqual(0.5);
    for (const name of ["Send back", "Cancel"])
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
  await openRow(page, "Stay in tune for an hour");
  d.refuse.push({ ok: false, reason: "storage" });
  await press(pane(page), approve);
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await openRow(page, "Last a day on one charge");
  await unmet(page, "A week switched off").check();
  const note = pane(page).getByLabel(what);
  await note.focus();
  await page.keyboard.type("Dead in three days");
  await clear(page);
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "Hub couldn't confirm that your approval was saved. It's still here, so try again.",
  );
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
  await openRow(page, "Stay in tune");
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
  await openRow(page, "Stay in tune");
  await expect(pane(page)).toContainText("<b>Verified</b> by you https://example.invalid/a");
  await expect(pane(page)).toContainText("[You checked it](https://example.invalid/b)");
  expect(await pane(page).locator("a, img, iframe, [href], [src]").count()).toBe(0);
  // Its words stand in a marked block. Hub's own line says whose word it is.
  await expect(pane(page).locator(".req-said", { hasText: "You checked it" })).toHaveCount(1);
  await expect(pane(page).locator(".whole-reports small")).toHaveText("Builder says it's met");
});

test("the Inbox shows checks and proposals, and Agents what came of them (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  const quiet = d.need("Quiet when idle");
  d.piece("Shield it", [quiet], { stage: "Done" });
  d.check([quiet]);
  const day = d.need("Last a day");
  d.piece("Fit a bigger cell", [day]);
  d.send(d.piece("Sleep when idle", [day]), "Builder", -15);
  d.propose({ title: "Start below freezing" }, "**Two** people asked for it.");
  await open(page, d);
  await expectNeedYou(page, 3);
  await expect(rows(page)).toHaveText([
    /Check.*Stay in tune for an hour.*Synth/s,
    /Decide.*New requirement: Start below freezing.*Synth/s,
    /Check.*Sleep when idle.*Synth/s,
  ]);
  expect(await strays(view(page))).toEqual([]);
  // A proposal is read and answered here, with the agent's reason as it wrote it.
  await openRow(page, "Start below freezing");
  await expect(button(pane(page), "SY-R4")).toBeVisible();
  await expect(pane(page)).toContainText("**Two** people asked for it.");
  await expect(button(pane(page), "Approve the requirement")).toBeVisible();

  await openProject(page);
  const wants = await openPart(page, "Requirements");
  await button(wants, "Show 1 finished, dropped or kept for later").click();
  await expect(wants).toContainText(/SY-R2.*Quiet when idle.*Met/s);
  await goTo(page, "Agents");
  await openAgent(page, "Builder");
  expect(await strays(view(page))).toEqual([]);
  await shot(page, "agents");
  await page.setViewportSize({ width: 360, height: 740 });
  await fits(page, 360);
  await shot(page, "agents-narrow");
});

test("work names what it is for, and a requirement is found by key, ID or title (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, trim } = d.three();
  d.need("Quiet when idle", { ref: "H33" });
  const extra = d.issue("Calibrate it");
  await open(page, d);
  const palette = page.getByRole("dialog", { name: "Search" });
  const find = async (query: string) => {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill(query);
  };
  await find("h33");
  await expect(palette.getByRole("option").first()).toHaveText(
    /H33 Quiet when idle\s*Requirement in Synth: Not started yet/,
  );
  await palette.getByRole("combobox").fill("stay tune");
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("heading", { level: 3, name: /^SY-R1/ })).toBeFocused();

  // An item says which it is for, and leads there. Its own check has a way to the whole.
  await find("sy-1");
  await page.keyboard.press("Enter");
  await fold(page, "Questions and checks");
  await fold(page, "Details");
  const inspector = issue(page);
  await expect(inspector).toContainText("For SY-R1 Stay in tune for an hour");
  await expect(inspector).toContainText("Part of SY-R1, 3 of 3 issues built.");
  // While the whole can be checked, that is the main button.
  const green = "rgb(27, 107, 85)";
  await expect(button(inspector, "Check all of it")).toHaveCSS("background-color", green);
  await expect(button(inspector, approve)).not.toHaveCSS("background-color", green);
  await shot(page, "issue-panel");
  await press(inspector, "Check all of it");
  await expect(title(page)).toHaveText("Stay in tune for an hour");
  await page.keyboard.press("Escape");
  await expect(button(inspector, "Check all of it")).toBeFocused();
  // With more work to come it can't, and the piece's own Pass is the main one again.
  await goTo(page, "Inbox");
  await meanwhile(page, () => d.link(extra, tune, "Coordinator", 1));
  await find("sy-1");
  await page.keyboard.press("Enter");
  await fold(page, "Questions and checks");
  await expect(button(inspector, "Open SY-R1")).toBeVisible();
  await expect(button(inspector, "Check all of it")).toHaveCount(0);
  await expect(button(inspector, approve)).toHaveCSS("background-color", green);

  // A new item can be for one from the start.
  await newTask(page);
  const form = issue(page).locator(".work-form");
  await form.getByLabel("Title", { exact: true }).fill("Print the tuning card");
  await moreFields(page);
  await form.getByRole("checkbox", { name: "SY-R1 Stay in tune for an hour" }).check();
  await press(form, "Save");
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
  await newTask(page);
  const form = issue(page).locator(".work-form");
  await form.getByLabel("Title", { exact: true }).fill("Print the tuning card");
  await moreFields(page);
  const list = form.getByRole("group", { name: "Requirements this is for" });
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
  await expect(list).toContainText("No requirement matches.");
  await expect(list.getByRole("checkbox")).toHaveCount(2);
  await shot(page, "find-requirement");
  await press(form, "Save");
  await expect(form).toHaveCount(0);
  expect(d.sent).toMatchObject([{ type: "create", cites: [needs[11], tune] }]);
});

test("work for no requirement is checked as before (B62)", async ({ page }) => {
  const d = await desk();
  const label = d.issue("Label the box");
  d.send(label, "Builder", -20, { changed: "The labels are printed.", test: "Read them." });
  await open(page, d);
  await openRow(page, "Label the box");
  await expect(title(page)).toHaveText("Label the box");
  await expect(pane(page)).toContainText("The labels are printed.");
  // The one box is a step to try, which answers nothing.
  await expect(pane(page).getByRole("checkbox")).toHaveAccessibleName("Read them.");
  await expect(pane(page).locator(".whole-criteria")).toHaveCount(0);
  await expect(pane(page)).not.toContainText("Part of");
  await press(pane(page), approve);
  await wait(page);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  expect(d.sent.map((one) => one.type)).toEqual(["close"]);
});

/** Work that somebody moved to Review by hand, with an agent's question open on it. */
function byHand(d: WholeCheckDesk) {
  const id = d.issue("Print the case");
  d.claim(id, -60);
  d.ask(id, "Should it be black?", -59);
  d.act({ type: "release", id }, -58, "Builder");
  const fields = { kind: "Issue" as const, title: "Print the case", stage: "Review" as const };
  d.act({ type: "edit", id, fields } as WorkInput, -20);
  return id;
}

test("work that was moved to Review by hand waits for an open question too (B144)", async ({
  page,
}) => {
  const d = await desk();
  byHand(d);
  await open(page, d);
  await openRow(page, /Check.*Print the case/s);
  const asks = (scope: Locator) =>
    scope.getByRole("region", { name: "Builder asked you something about this" });
  await expect(asks(pane(page))).toContainText("Should it be black?");
  const yes = button(pane(page), "Approve and close");
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await yes.click({ force: true });
  await expect(button(asks(pane(page)), "Answer it")).toBeFocused();
  await shot(page, "by-hand-asks");

  // The same on the issue, where Activity has the button.
  await goTo(page, "Issues");
  await view(page).getByText("Print the case").first().click();
  await issue(page).getByText("Activity", { exact: true }).click();
  const there = button(issue(page), "Approve and close");
  await expect(there).toHaveAttribute("aria-disabled", "true");
  await there.click({ force: true });
  await expect(issue(page).locator("[data-ask]:focus")).toHaveCount(1);
  await shot(page, "by-hand-issue");
  await page.clock.runFor(6000);
  expect(d.sent).toEqual([]);
});

test("a requirement that was built before isn't met past an open question (B144)", async ({
  page,
}) => {
  const d = await desk();
  const id = d.piece("Trim it", [d.need("Stay in tune")]);
  d.claim(id, -60);
  d.ask(id, "Should it be black?", -59);
  d.act({ type: "release", id }, -58, "Builder");
  const fields = { kind: "Issue" as const, title: "Trim it", stage: "Done" as const };
  d.act({ type: "edit", id, fields } as WorkInput, -20);
  await open(page, d);
  await openProject(page);
  const part = await openPart(page, "Requirements");
  await part
    .getByRole("button", { name: /Stay in tune/ })
    .first()
    .click();
  await press(part, "I've checked it");
  const yes = button(part, "Approve and mark as met");
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await expect(part).toContainText("Builder asked you something about this. Answer that first");
  await shot(page, "met-asks");
  await yes.click({ force: true });
  await page.clock.runFor(6000);
  expect(d.sent).toEqual([]);
});

test("an answer counts only for the questions it was written for (B144)", async ({ page }) => {
  const d = await desk();
  const need = d.need("Stay in tune");
  const [trim, warm] = [d.piece("Trim it", [need]), d.piece("Warm it", [need], { stage: "Done" })];
  d.send(trim, "Builder", -30, { changed: "Trimmed. Does the hum bother you?" });
  await open(page, d);
  await openRow(page, "Stay in tune");
  const yes = button(pane(page), approve);
  const none = pane(page).getByRole("checkbox", { name: "This needs no answer" });
  const answer = pane(page).getByRole("textbox", { name: "Your answer (needed)" });
  await none.check();
  await expect(yes).toHaveAttribute("aria-disabled", "false");
  await none.uncheck();
  await answer.fill("No, go ahead");
  await expect(yes).toHaveAttribute("aria-disabled", "false");

  // Another piece goes back to work and comes with a question of its own.
  await meanwhile(page, () => {
    d.reopen(warm, "Third");
    const verify = { changed: "Warm now. Can I delete the old logs for good?" };
    d.act(
      { type: "review", id: warm, note: "Ready", release: true, verify } as WorkInput,
      1,
      "Third",
    );
  });
  await press(pane(page), "Show what changed");
  await expect(pane(page).locator(".asks-first blockquote")).toHaveCount(2);
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await expect(pane(page)).toContainText("Third asks something else since you wrote your answer.");
  await expect(answer).toHaveValue("No, go ahead");
  await expect(answer).toHaveAccessibleDescription(/The questions here have changed/);
  await shot(page, "asks-anew");
  // Whether it still fits is theirs to say.
  await press(pane(page), "keep it as it is");
  await expect(yes).toHaveAttribute("aria-disabled", "false");
  await expect(pane(page)).not.toContainText("The questions here have changed");
});

test("a suggested title leaves alone what the owner typed and ticked meanwhile (B146)", async ({
  page,
}) => {
  const d = await desk();
  d.three();
  await open(page, d);
  const ai = await suggests(page, "title", [{ kind: "title", title: "The pitch drifts" }]);
  await openRow(page, "Stay in tune for an hour");
  // With nothing typed there is nothing of theirs to send, whatever they ticked.
  await unmet(page, "A cold start settles within two minutes").check();
  await expect(pane(page).locator(".suggest [role=status]")).toHaveText(
    "Write something first, and Claude can suggest a title for it.",
  );
  await button(pane(page), "Suggest a title").click({ force: true });
  expect(ai.asked).toEqual([]);

  const wrong = pane(page).getByLabel(/^What went wrong/);
  await wrong.fill("It drifts.");
  await expect(pane(page).locator(".suggest [role=status]")).toHaveText(
    "Sends this text and the requirement's title to Claude.",
  );
  await press(pane(page), "Suggest a title");
  await expect.poll(() => ai.asked.length).toBe(1);
  await wrong.fill("It drifts. After ten minutes it is a semitone off.");
  await unmet(page, "An hour later it is within three cents").check();
  ai.answer();
  await expect(pane(page).getByLabel("Bug title")).toHaveValue("The pitch drifts");
  await expect(wrong).toHaveValue("It drifts. After ten minutes it is a semitone off.");
  await expect(pane(page).getByRole("checkbox", { name: /^Not met: /, checked: true })).toHaveCount(
    2,
  );
});
