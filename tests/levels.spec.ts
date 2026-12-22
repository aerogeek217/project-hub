import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { LevelsDesk } from "./fixtures/levels-desk";

/* How much the owner checks, on screen (B63). A stubbed desktop answers by the rules every write
   follows, on synthetic projects. */
const at = new Date(2026, 11, 22, 12);
const view = (page: Page) => page.locator("main > .page");
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
/** The button in the project's top line. */
const checks = (page: Page) => view(page).locator(".checks-button");
const dialog = (page: Page) => page.getByRole("dialog", { name: "How much you check in Synth" });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const radio = (scope: Locator, name: string) => scope.getByRole("radio", { name, exact: true });
const area = (scope: Locator, name: string) => scope.getByRole("combobox", { name, exact: true });
/** An area on the map. */
const onMap = (page: Page, name: string) =>
  view(page).locator(".map-area").filter({ hasText: name });
const waits = (page: Page) => dialog(page).locator(".levels-foot [role=status]");
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/levels-${name}.png`, fullPage: true });
/** Neither the page nor the dialog scrolls sideways. */
async function fits(page: Page, width: number, scope?: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  if (!scope) return;
  const wide = await scope.evaluate(
    (root) =>
      [root, ...root.querySelectorAll("div")].filter((e) => e.scrollWidth > e.clientWidth + 1)
        .length,
  );
  expect(wide).toBe(0);
}

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/levels-desk")>(
    fileURLToPath(new URL("./fixtures/levels-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.LevelsDesk(at);
}
async function open(page: Page, d: LevelsDesk, width = 1280, days = 0) {
  await page.clock.install({ time: new Date(at.getTime() + days * 86_400_000) });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return d.projects();
  });
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  // An error is told as it is over IPC: by its message.
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
      hubSettings: (input?: unknown) => Promise<unknown>;
    };
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: [], events: [], changes }),
      },
    });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
}
async function openProject(page: Page, name = "Synth") {
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(view(page)).toHaveAccessibleName(name);
}
/** Opens one of the project's sub-pages. */
const openPage = (page: Page, name: RegExp) =>
  view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name })
    .click();
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}

test("the owner sets a level for a project and one area (B63)", async ({ page }) => {
  const d = await desk();
  const { sound, filter } = d.levels();
  const before = d.p.revision;
  await open(page, d);
  await openProject(page);
  await expect(checks(page)).toHaveText("Your checks: Checkpoints");
  await checks(page).click();
  const box = dialog(page);
  await expect(radio(box, "Same as my other projects")).toBeChecked();
  await expect(radio(box, "Same as my other projects")).toBeFocused();
  await expect(radio(box, "Same as my other projects")).toHaveAccessibleDescription(
    "That is Checkpoints now.",
  );
  await expect(box).toContainText("In the last 30 days agents closed 1 piece without your check.");
  // The areas are folded until one of them has its own.
  await expect(area(box, "Sound")).toBeHidden();
  await expect(waits(page)).toBeEmpty();
  await radio(box, "Delegated").check();
  await expect(waits(page)).toHaveText(
    "The 3 pieces waiting for you stay with you, but another agent may close them first.",
  );
  await box.getByText("Areas", { exact: true }).click();
  await area(box, "Sound").selectOption("Hands-on");
  await expect(waits(page)).toHaveText(
    "The 3 pieces waiting for you stay with you, and no agent can close them.",
  );
  await area(box, "Power").selectOption("Checkpoints");
  await expect(box).toContainText("Because part of this project is Delegated");
  await area(box, "Power").selectOption("Same as the project");
  await expect(box).not.toContainText("Because part of this project is Delegated");
  await expect(box.locator("summary")).toHaveText("Areas, 1 with its own setting");
  await shot(page, "dialog");
  // Nothing is written until Save.
  expect(d.p.revision).toBe(before);
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on", capability: sound },
    { type: "level", level: "delegated" },
  ]);
  await expect(checks(page)).toHaveText("Your checks: Delegated, 1 area differs");
  await expect(checks(page)).toBeFocused();
  await expect(onMap(page, "Sound")).toContainText("Your checks: Hands-on");
  await expect(onMap(page, "Power")).not.toContainText("Your checks");
  await shot(page, "project");

  // The panel of an item says what holds there.
  await openPage(page, /^All work/);
  await view(page)
    .getByRole("button", { name: /Tune the filter/ })
    .first()
    .click();
  const line = view(page).locator(".owner-check p");
  await expect(line).toHaveText("Only you can finish work here.");
  // It is ticked once the desktop has answered.
  const mark = view(page).getByRole("checkbox", { name: "I'll check this myself" });
  await mark.click();
  await expect(mark).toBeChecked();
  await expect(line).toHaveCount(0);
  expect(d.sent.at(-1)).toEqual({ type: "ownerCheck", id: filter, on: true });

  // Cleared again, history says so in words.
  await checks(page).click();
  await expect(area(dialog(page), "Sound")).toHaveValue("hands-on");
  await area(dialog(page), "Sound").selectOption("Same as the project");
  await radio(dialog(page), "Same as my other projects").check();
  await button(dialog(page), "Save").click();
  await expect(checks(page)).toHaveText("Your checks: Checkpoints");
  await openPage(page, /^History/);
  const history = view(page).locator(".project-history");
  for (const words of [
    "You set how much you check: Hands-on for Sound",
    "You set how much you check: Delegated",
    "You set how much you check: Sound no longer has its own setting",
    "You set how much you check: same as your other projects",
  ])
    await expect(history.getByText(words, { exact: true })).toHaveCount(1);
  await expect(history).not.toContainText("null");
});

test("the default reaches projects without their own (B63)", async ({ page }) => {
  const d = await desk();
  d.levels();
  await open(page, d);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const box = settings(page);
  await button(box, "How much you check").click();
  await expect(radio(box, "Checkpoints")).toBeChecked();
  await expect(box.getByRole("listitem").filter({ hasText: "Radio" })).toHaveText("Radio Hands-on");
  await expect(box.getByRole("listitem").filter({ hasText: "Synth" })).toHaveCount(0);
  await radio(box, "Delegated").check();
  await shot(page, "settings");
  // Closing asks first, from any page of Settings.
  await button(box, "Priorities").click();
  await page.keyboard.press("Escape");
  await expect(box.getByRole("alert")).toHaveText(
    "You haven't saved what you chose. Save it, or press Cancel to leave things as they were.",
  );
  await expect(radio(box, "Delegated")).toBeChecked();
  // One that never arrives says so, and goes again.
  d.refuses = 1;
  await button(box, "Save settings").click();
  await expect(box.getByRole("alert")).toHaveText("Nothing was saved. Try again.");
  await expect(radio(box, "Delegated")).toBeChecked();
  // Another window names a status and sets the default meanwhile: the one stays, the other is shown.
  const statuses = d.prefs.statuses.map((s, i) => (i ? s : { ...s, name: "Someday" }));
  d.settings({ ...d.prefs, statuses, review: { level: "hands-on" } });
  await button(box, "Save settings").click();
  await expect(box.getByRole("alert")).toHaveText(
    "Nothing was saved. This changed to Hands-on in another window while you had it open. Save again to change it to Delegated.",
  );
  expect(d.prefs.review).toEqual({ level: "hands-on" });
  await button(box, "Save settings").click();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "delegated" });
  expect(d.prefs.statuses[0]?.name).toBe("Someday");
  // The one without its own follows, and the other keeps what it has.
  await openProject(page);
  await expect(checks(page)).toHaveText("Your checks: Delegated");
  await checks(page).click();
  await expect(radio(dialog(page), "Same as my other projects")).toHaveAccessibleDescription(
    "That is Delegated now.",
  );
  await button(dialog(page), "Cancel").click();
  await page.getByRole("banner").getByRole("link", { name: /^Now/ }).click();
  await openProject(page, "Radio");
  await expect(checks(page)).toHaveText("Your checks: Hands-on");
  expect(d.sent).toEqual([]);
});

test("the settings work by keyboard at 360 pixels (B63)", async ({ page }) => {
  const d = await desk();
  d.levels();
  const long =
    "A very long area name that has to wrap, with Donaudampfschifffahrtsgesellschaft in it";
  for (let i = 1; i <= 25; i++) d.issue(`${long} ${i}`, { kind: "Epic" });
  await open(page, d, 360);
  await openProject(page);
  await fits(page, 360);
  await checks(page).focus();
  await page.keyboard.press("Enter");
  const box = dialog(page);
  await expect(radio(box, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(radio(box, "Hands-on")).toHaveAccessibleDescription(/^Nothing is finished/);
  await page.keyboard.press("Tab");
  await expect(box.locator("summary")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(area(box, `${long} 25`)).toBeVisible();
  await fits(page, 360, box);
  await shot(page, "dialog-360");
  // The list scrolls under the buttons, which stay in view.
  await area(box, `${long} 25`).focus();
  await expect(area(box, `${long} 25`)).toBeInViewport();
  await expect(button(box, "Save")).toBeInViewport();
  const [last, foot] = [
    await area(box, `${long} 25`).boundingBox(),
    await box.locator(".levels-foot").boundingBox(),
  ];
  expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(foot?.y ?? 0);
  // Escape asks first and leaves everything as it is.
  await page.keyboard.press("Escape");
  await expect(box.getByRole("alert")).toContainText("You haven't saved what you chose.");
  await expect(button(box, "Save")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(radio(box, "Hands-on")).toBeChecked();
  expect(d.sent).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(checks(page)).toBeFocused();
  await expect(checks(page)).toHaveText("Your checks: Hands-on");
  await fits(page, 360);
  // With nothing chosen, Escape just closes, and focus goes back.
  await page.keyboard.press("Enter");
  await expect(radio(box, "Hands-on")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(checks(page)).toBeFocused();
  // Little height, as at 200% zoom: the last thing in the dialog can still be reached.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.keyboard.press("Enter");
  await button(box, "Save").scrollIntoViewIfNeeded();
  await expect(button(box, "Save")).toBeInViewport();
  await fits(page, 640, box);
  await shot(page, "dialog-zoomed");
});

test("a save that fails keeps the choices, and levels changed elsewhere are shown first (B63)", async ({
  page,
}) => {
  const d = await desk();
  const { sound, power } = d.levels();
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const box = dialog(page);
  await radio(box, "Hands-on").check();
  await box.getByText("Areas", { exact: true }).click();
  await area(box, "Sound").selectOption("Delegated");
  // Nothing answers, both times it is asked.
  d.down = 2;
  await button(box, "Save").click();
  await expect(box.getByRole("alert")).toHaveText(
    "Hub couldn't confirm it for the project, and it isn't saved for Sound yet. Try again.",
  );
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await expect(button(box, "Save")).toBeFocused();
  // Another window sets a level meanwhile: the owner sees it before anything of theirs is written.
  await meanwhile(page, () => d.act({ type: "level", level: "checkpoints", capability: power }, 2));
  await expect(box.getByRole("alert")).toContainText("Power is Checkpoints now.");
  await expect(button(box, "Save")).toHaveCount(0);
  await expect(button(box, "Go on with my choices")).toBeFocused();
  expect(d.sent).toEqual([]);
  await button(box, "Go on with my choices").click();
  await expect(area(box, "Power")).toHaveValue("checkpoints");
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on" },
    { type: "level", level: "delegated", capability: sound },
  ]);
  await expect(checks(page)).toHaveText("Your checks: Hands-on, 2 areas differ");

  // Seen only on Save, when the page hadn't looked since: refused, shown, and not overwritten.
  await checks(page).click();
  await radio(box, "Checkpoints").check();
  d.act({ type: "level", level: "delegated" }, 3);
  await button(box, "Save").click();
  await expect(box.getByRole("alert")).toContainText("The project is Delegated now.");
  await expect(radio(box, "Checkpoints")).toBeChecked();
  await expect(button(box, "Go on with my choices")).toBeFocused();
  await button(box, "Cancel").click();
  await expect(checks(page)).toHaveText("Your checks: Delegated, 1 area differs");
});

test("the demo sets how much you check, for a project and by default (B63)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Macro Pad");
  await expect(checks(page)).toHaveText("Your checks: Checkpoints");
  await checks(page).click();
  const box = page.getByRole("dialog", { name: "How much you check in Macro Pad" });
  await radio(box, "Hands-on").check();
  await expect(box.locator(".levels-foot [role=status]")).toContainText("waiting for you");
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("Your checks: Hands-on");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await button(settings(page), "How much you check").click();
  await expect(settings(page).getByRole("listitem")).toHaveText("Macro Pad Hands-on");
  await radio(settings(page), "Delegated").check();
  await button(settings(page), "Save settings").click();
  await expect(settings(page)).toHaveCount(0);
  // Both are still there after a reload.
  await page.reload();
  await openProject(page, "Macro Pad");
  await expect(checks(page)).toHaveText("Your checks: Hands-on");
  await checks(page).click();
  await expect(radio(box, "Same as my other projects")).toHaveAccessibleDescription(
    "That is Delegated now.",
  );
});

/* Spot checks: closes in a Delegated project that Hub picked for the owner to look at. */

const now = (page: Page) => page.getByRole("link", { name: /^Now/ });
const landed = (page: Page) => page.getByRole("region", { name: "Landed this week" });
const requests = (page: Page) => page.getByRole("region", { name: "Requests" });
const tab = (page: Page, name: string | RegExp) =>
  requests(page)
    .getByRole("navigation", { name: "Request filters" })
    .getByRole("button", { name, exact: true });
const rows = (page: Page) => requests(page).locator(".inbox-row");
const pane = (page: Page) => requests(page).getByRole("complementary", { name: "Details" });
const title = (page: Page) => pane(page).getByRole("heading", { level: 2 });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const amber = (scope: Locator) => scope.locator("[data-tone=wait]");
const says = [
  "Coordinator closed this without your check.",
  "Hub picked it for you to look at.",
  "If you leave it, it stays closed.",
].join(" ");
const sent = {
  changed: "The trimmer sits on the board.",
  test: "Turn it on cold and count to 120.",
  expected: "The tuner stops moving.",
  build: "dist/synth-0.4.uf2",
};

test("a spot check is passed from Landed (B63)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  d.closed("Label the jack", -60, {}, [], false);
  d.closed("Tune the filter", -90);
  await open(page, d);
  // It asks for nothing, so it is counted nowhere.
  await expect(now(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(landed(page)).toContainText("2 picked for you to look at.");
  const row = landed(page).getByRole("listitem");
  await expect(row).toHaveCount(3);
  const picked = "Closed by Coordinator, not checked by you. Picked for you to look at.";
  await expect(row.nth(0)).toContainText("Tune the filter");
  await expect(row.nth(0)).toContainText(picked);
  await expect(row.nth(1)).toContainText("Trim the oscillator");
  await expect(row.nth(1)).toContainText(picked);
  // The last to land comes after them, since nobody picked it.
  await expect(row.nth(2)).toContainText("Closed by Coordinator, not checked by you");
  await expect(row.nth(2)).not.toContainText("Picked");
  await expect(amber(landed(page))).toHaveCount(0);
  await shot(page, "spot-landed");

  await button(landed(page), /Trim the oscillator$/).click();
  await expect(tab(page, "Spot checks")).toHaveAttribute("aria-pressed", "true");
  await expect(tab(page, "All 0")).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toHaveAttribute("aria-current", "true");
  await expect(rows(page).first()).toBeFocused();
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page)).toContainText(says);
  await expect(pane(page)).toContainText("Coordinator's notePlayed it for an hour, and it holds.");
  await expect(pane(page)).toContainText("What changedThe trimmer sits on the board.");
  await expect(pane(page)).toContainText("dist/synth-0.4.uf2");
  await expect(amber(requests(page))).toHaveCount(0);
  await shot(page, "spot-pane");

  // Five seconds to take it back, as with any answer.
  await button(pane(page), "Pass").click();
  await expect(bar(page)).toContainText("SY-1 passed. Saving in 5 seconds.");
  await button(bar(page), "Undo").click();
  await expect(button(pane(page), "Pass")).toBeVisible();
  expect(d.sent).toEqual([]);
  await button(pane(page), "Pass").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 passed. It stays closed.");
  expect(d.sent).toEqual([{ type: "close", id: trim.id, request: trim.spot }]);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await now(page).click();
  await expect(landed(page)).toContainText("1 picked for you to look at.");
  await expect(row.filter({ hasText: "Trim the oscillator" })).toContainText(
    "Closed by Coordinator, checked by you",
  );
});

test("a spot check is failed with a bug, and none is lost when an agent is faster (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  const filter = d.closed("Tune the filter", -90);
  await open(page, d);
  await button(landed(page), /Trim the oscillator$/).click();
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press("d");
  const wrong = pane(page).getByLabel("What went wrong");
  await expect(wrong).toBeFocused();
  await wrong.fill("It drifts when warm");
  await expect(pane(page)).toContainText("Sends SY-1 back to Builder and files a bug.");
  // The answer never gets there. The bar leads back to the check, with the words still in it.
  d.down = 1;
  await button(pane(page), "Fail and send back").click();
  await expect(bar(page)).toContainText("SY-1 failed. Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Couldn't confirm your answer was saved.");
  await now(page).click();
  await button(bar(page), "Open").click();
  await expect(tab(page, "Spot checks")).toHaveAttribute("aria-pressed", "true");
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page)).toContainText(says);
  await expect(wrong).toHaveValue("It drifts when warm");
  await button(bar(page), "Try again").click();
  await expect(bar(page)).toContainText("SY-1 is back with Builder, with bug SY-3.");
  expect(d.sent).toMatchObject([
    { type: "return", id: trim.id, request: trim.spot, note: "It drifts when warm" },
  ]);

  // The next one is taken back in hand while the owner writes: what they had stays, and says why.
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await button(pane(page), "Fail…").click();
  await wrong.fill("It clicks");
  await meanwhile(page, () => d.reopen(filter.id, "Third"));
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await expect(pane(page)).toContainText("Third reopened SY-2.");
  await expect(pane(page)).toContainText("It clicks");
  await expect(title(page)).toBeFocused();
  await expect(rows(page)).toHaveCount(0);
  // Closed again it is picked for certain, and has their words.
  await meanwhile(page, () => {
    d.act({ type: "review", id: filter.id, note: "Ready", release: true }, 3, "Third");
    d.act({ type: "close", id: filter.id, note: "No clicks" }, 4, "Coordinator");
  });
  await expect(pane(page)).toContainText("Coordinator closed SY-2 again. Your note is kept.");
  await button(pane(page), "Open the new check").click();
  await expect(pane(page)).toContainText("Coordinator's noteNo clicks");
  await expect(wrong).toHaveValue("It clicks");
});

test("a spot check of one piece leads to the check of its whole requirement, and back (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const need = d.need("Stay in tune", { criteria: [{ text: "From cold" }] });
  const log = d.piece("Log the drift", [need]);
  const trim = d.closed("Trim the oscillator", -120, sent, [need]);
  d.send(log, "Third", -30);
  await open(page, d);
  await expect(now(page)).toHaveAccessibleName("Now, 1 needs you");
  await button(landed(page), /Trim the oscillator$/).click();
  await expect(pane(page)).toContainText("Part of SY-R1, 2 of 2 pieces done.");
  await button(pane(page), "Check it whole").click();
  await expect(tab(page, "All 1")).toHaveAttribute("aria-pressed", "true");
  await expect(title(page)).toHaveText("SY-R1 Stay in tune");
  await expect(pane(page)).toContainText("Closed by Coordinator, not checked by you");
  // Failed, it is work to come again, and the whole says so before it could be passed.
  await tab(page, "Spot checks").click();
  await button(pane(page), "Fail…").click();
  await pane(page).getByLabel("What went wrong").fill("It drifts");
  await button(pane(page), "Fail and send back").click();
  await tab(page, "All 1").click();
  await expect(title(page)).toHaveText("SY-R1 Stay in tune");
  await rows(page).first().click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-2 is back with Builder, with bug SY-3.");
  await expect(pane(page)).toContainText("SY-R1 also needs SY-2, which isn't done yet.");
  expect(d.sent).toMatchObject([{ type: "return", request: trim.spot }]);
});

test("a spot check that is left alone goes by itself, and can still be answered on its work (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.closed("Trim the oscillator", -120, sent);
  await open(page, d, 1280, 14);
  await expect(landed(page)).toContainText("Nothing was finished in the last seven days.");
  await openProject(page);
  await openPage(page, /^All work/);
  await button(view(page), /Trim the oscillator$/).click();
  const item = view(page).getByRole("region", { name: "Requests on this item" });
  await expect(item).toContainText("Spot check");
  await expect(item).toContainText(
    "Closed by Coordinator · 14 days ago · picked for you to look at",
  );
  await expect(amber(item)).toHaveCount(0);
  await shot(page, "spot-item");
  // All of it is still there to read, for as long as the owner has it open.
  await button(item, "Open the spot check").click();
  await expect(tab(page, "Spot checks")).toHaveAttribute("aria-pressed", "true");
  await expect(pane(page)).toContainText(says);
  await expect(pane(page)).toContainText("Turn it on cold and count to 120.");
  await tab(page, /^All/).click();
  await expect(tab(page, "Spot checks")).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await button(view(page), /Trim the oscillator$/).click();
  await button(item, "Pass").click();
  await expect(bar(page)).toContainText("SY-1 passed.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 passed. It stays closed.");
  await expect(item).toContainText("you passed it");
});

test("spot checks work by keyboard at 360 pixels (B63)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  const need = d.need("Stay in tune", { criteria: [{ text: "A cold start settles" }] });
  d.piece("Log the drift", [need]);
  const criteria = [d.report(need, 1, "yes", "Settled after 80 seconds.")];
  d.closed("Trim the oscillator", -120, { ...sent, criteria }, [need]);
  d.closed("Tune the filter", -90);
  await open(page, d, 360);
  await button(landed(page), /Trim the oscillator$/).focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText(says);
  await expect(pane(page)).toContainText("What Builder says of SY-R1");
  await expect(pane(page)).toContainText("Builder says it's met");
  await expect(pane(page)).toContainText("Part of SY-R1, 1 of 2 pieces done.");
  await fits(page, 360, pane(page));
  await shot(page, "spot-360");
  await rows(page).first().focus();
  await page.keyboard.press("j");
  await expect(rows(page).nth(1)).toBeFocused();
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await page.keyboard.press("a");
  await expect(button(pane(page), "Pass")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText("SY-2 passed. Saving in 5 seconds.");
  await fits(page, 360, pane(page));
  await page.clock.runFor(5200);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  // The last one leaves the owner on the tab, which says so and goes once they leave it.
  await rows(page).first().focus();
  await page.keyboard.press("d");
  await page.keyboard.type("It clicks");
  await button(pane(page), "Fail and send back").press("Enter");
  await expect(bar(page)).toContainText("SY-3 failed.");
  await page.clock.runFor(5200);
  await expect(requests(page)).toContainText("There are no more spot checks.");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await tab(page, /^All/).press("Enter");
  await expect(tab(page, "Spot checks")).toHaveCount(0);
});
