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
async function open(page: Page, d: LevelsDesk, width = 1280, days = 0, minutes = 0) {
  const time = new Date(at.getTime() + (days * 1440 + minutes) * 60_000);
  await page.clock.install({ time });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return d.projects();
  });
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  // An error is told as it is over IPC: by its message.
  await page.exposeFunction("hubSettings", async (input?: unknown) => {
    const stored = d.settings(input ?? undefined);
    if (input) await d.slow;
    return stored;
  });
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
        images: async () => ({ type: "read", problem: "gone" }),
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

/** Keeps what became of each write from the page, until what it returns is called. */
function slowly(d: LevelsDesk) {
  let answer = () => {};
  d.slow = new Promise<void>((go) => {
    answer = go;
  });
  return () => {
    d.slow = undefined;
    answer();
  };
}
/** An area's title as it stands inside a sentence. */
const apart = (title: string) => `\u2068${title}\u2069`;
/** Opens Settings on how much the owner checks. */
async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await button(settings(page), "How much you check").click();
  return settings(page);
}
const unsaved =
  "You haven't saved what you chose. Save it, or press Cancel to leave things as they were.";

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
  await expect(box.getByRole("alert")).toHaveText(unsaved);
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
    `Hub couldn't confirm it for the project, and it isn't saved for ${apart("Sound")} yet. Try again.`,
  );
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await expect(button(box, "Save")).toBeFocused();
  // Another window sets a level meanwhile: the owner sees it before anything of theirs is written.
  await meanwhile(page, () => d.act({ type: "level", level: "checkpoints", capability: power }, 2));
  await expect(box.getByRole("alert")).toContainText(`${apart("Power")} is Checkpoints now.`);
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

test("no way out of Settings drops a default the owner hasn't saved (B63)", async ({ page }) => {
  const d = await desk();
  d.levels();
  await open(page, d);
  // One watched folder, which its page in Settings can open for review.
  await page.evaluate(() => {
    const id = "7d3cbb3e-6a2e-4c8e-9f63-0a3f4f1f2a11";
    const at = { rootDevice: "1", device: "1", fileId: "1" };
    const location = { id, kind: "folder", path: "/synthetic", platform: "linux", ...at };
    const root = { location, enabled: true, minutes: 60, exclusions: [] };
    const hub = window as unknown as { portfolio: object };
    Object.assign(hub.portfolio, { discover: async () => ({ kind: "watches", roots: [root] }) });
  });
  const box = await openSettings(page);
  await radio(box, "Delegated").check();
  const mine = button(box, "How much you check, not saved");
  const outs = [
    () => button(box, "Close settings").click(),
    () => page.keyboard.press("Escape"),
    () => button(box, "Agent access").click(),
    () => button(box, "Discover projects").click(),
    () => button(box, "Rescan and review").click(),
  ];
  for (const out of outs) {
    await button(box, "Watched folders").click();
    await expect(button(box, "Rescan and review")).toBeVisible();
    await out();
    await expect(box.getByRole("alert")).toHaveText(unsaved);
    await expect(radio(box, "Delegated")).toBeChecked();
    // What was pressed may be gone with its page.
    await expect(mine).toBeFocused();
  }
  await expect(page.getByRole("dialog")).toHaveCount(1);
  // Cancel is how they leave it, and then every way out just goes.
  await button(box, "Cancel").click();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toBeUndefined();
  await openSettings(page);
  await button(box, "Watched folders").click();
  await button(box, "Rescan and review").click();
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

test("Settings saves the default with the other definitions, and says how it went (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.levels();
  await open(page, d);
  const box = settings(page);
  const name = box.getByRole("textbox", { name: "Name 1", exact: true });
  /** Chooses a default and gives the first priority another name. */
  async function both(level: string, title: string) {
    await openSettings(page);
    await radio(box, level).check();
    await button(box, "Priorities").click();
    await name.fill(title);
  }
  const save = () => button(box, "Save settings").click();
  await both("Hands-on", "Urgent");
  // Nothing is chosen or typed any more until the save is answered: it would be dropped then.
  const answer = slowly(d);
  await save();
  await expect(box.locator(".plan-split")).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(box).toBeVisible();
  answer();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "hands-on" });
  expect(d.prefs.priorities[0]?.name).toBe("Urgent");
  // The item's line follows it where the project and the area have none.
  await openProject(page);
  await openPage(page, /^All work/);
  await view(page)
    .getByRole("button", { name: /Tune the filter/ })
    .first()
    .click();
  await expect(view(page).locator(".owner-check p")).toHaveText("Only you can finish work here.");

  // Its answer lost, it is still known to be saved.
  await both("Delegated", "Now");
  d.forgets = 1;
  await save();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "delegated" });
  expect(d.prefs.priorities[0]?.name).toBe("Now");

  // Another window was first: nothing of that is overwritten, and Cancel is the way on.
  await both("Hands-on", "First");
  const statuses = d.prefs.statuses.map((s, i) => (i ? s : { ...s, name: "Someday" }));
  d.settings({ ...d.prefs, statuses });
  await save();
  await expect(box.getByRole("alert")).toHaveText(
    "Your settings changed in another window meanwhile. Press Cancel, then open Settings again to see what is saved now.",
  );
  expect(d.prefs.priorities[0]?.name).toBe("Now");
  await button(box, "Cancel").click();
  await expect(box).toHaveCount(0);
  await openSettings(page);
  await expect(radio(box, "Delegated")).toBeChecked();

  // Another window set the default, and the owner settles on the same: there is nothing to save.
  await radio(box, "Checkpoints").check();
  d.settings({ ...d.prefs, review: { level: "hands-on" } });
  const { revision } = d.prefs;
  await save();
  await expect(box.getByRole("alert")).toContainText("This changed to Hands-on in another window");
  await radio(box, "Hands-on").check();
  await save();
  await expect(box).toHaveCount(0);
  expect(d.prefs.revision).toBe(revision);
});

test("the dialog waits for its save, and keeps what a part of it did (B63)", async ({ page }) => {
  const d = await desk();
  const { sound } = d.levels();
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const box = dialog(page);
  const body = box.locator(".levels-body");
  await radio(box, "Hands-on").check();
  await box.getByText("Areas", { exact: true }).click();
  await area(box, "Sound").selectOption("Delegated");
  await expect(body).not.toHaveAttribute("inert");
  // The second of the two writes never gets there, asked twice.
  const write = d.work.bind(d);
  let writes = 0;
  d.work = (cmd) => {
    writes++;
    return writes === 2 || writes === 3 ? { ok: false, reason: "storage" } : write(cmd);
  };
  const answer = slowly(d);
  await button(box, "Save").click();
  await expect(button(box, "Saving…")).toBeVisible();
  await expect(body).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await button(box, "Close").click();
  await expect(box).toBeVisible();
  answer();
  await expect(box.getByRole("alert")).toHaveText(
    `Saved for the project. Hub couldn't confirm it for ${apart("Sound")}. Try again.`,
  );
  await expect(body).not.toHaveAttribute("inert");
  // What was saved is no change of somebody else's, and only the rest goes again.
  await expect(button(box, "Go on with my choices")).toHaveCount(0);
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on" },
    { type: "level", level: "delegated", capability: sound },
  ]);

  // Another window sets a level between two writes: what was saved is said with what changed.
  await checks(page).click();
  await radio(box, "Checkpoints").check();
  await area(box, "Sound").selectOption("Hands-on");
  let first = true;
  d.work = (cmd) => {
    const result = write(cmd);
    if (!first) return result;
    first = false;
    d.act({ type: "level", level: "delegated" }, 5);
    return { ok: false, reason: "storage" };
  };
  await button(box, "Save").click();
  await expect(box.getByRole("alert")).toHaveText([
    `Saved for ${apart("Sound")}, but not for the project.`,
    "How much you check here changed while you had this open. The project is Delegated now. The rest of what you chose isn't saved yet.",
  ]);
  await expect(button(box, "Go on with my choices")).toBeFocused();
  await button(box, "Go on with my choices").click();
  await expect(box.getByRole("alert")).toHaveCount(0);
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("Your checks: Checkpoints, 1 area differs");
});

test("an area that goes while the dialog is open is named, and focus stays in the dialog (B63)", async ({
  page,
}) => {
  const d = await desk();
  const { power } = d.levels();
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const box = dialog(page);
  await box.getByText("Areas", { exact: true }).click();
  await area(box, "Power").selectOption("Hands-on");
  await meanwhile(page, () => d.act({ type: "dismiss", id: power }, 2));
  await expect(area(box, "Power")).toHaveCount(0);
  await expect(box.getByRole("alert")).toHaveText(
    `${apart("Power")} isn't an area of this project any more, so it can't have its own setting.`,
  );
  // The notice of a change elsewhere takes the place of Save, and goes once that is what they chose.
  await radio(box, "Hands-on").check();
  await button(box, "Save").focus();
  await meanwhile(page, () => d.act({ type: "level", level: "delegated" }, 3));
  await expect(button(box, "Go on with my choices")).toBeFocused();
  await meanwhile(page, () => d.act({ type: "level", level: "hands-on" }, 4));
  await expect(button(box, "Go on with my choices")).toHaveCount(0);
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(radio(box, "Hands-on")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(checks(page)).toBeFocused();
  expect(d.sent).toEqual([]);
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

/** The requests on a piece of work, on its own page in the project. */
async function onItem(page: Page, name: RegExp) {
  await openProject(page);
  await openPage(page, /^All work/);
  await button(view(page), name).click();
  return view(page).getByRole("region", { name: "Requests on this item" });
}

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
  const item = await onItem(page, /Trim the oscillator$/);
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

test("the spot check in front of the owner stays past its two weeks, picked or not (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  d.closed("Tune the filter", -90);
  // A minute before the first one's time is up.
  await open(page, d, 1280, 14, -121);
  // The page listens for the keys once it has drawn what it loaded.
  await expect(landed(page)).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  await tab(page, "Spot checks").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await page.clock.runFor(90_000);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(rows(page)).toHaveCount(2);
  // Answered, it is one less, and the next comes up.
  await button(pane(page), "Pass").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 passed. It stays closed.");
  await expect(title(page)).toHaveText(/Tune the filter$/);
  expect(d.sent).toEqual([{ type: "close", id: trim.id, request: trim.spot }]);
  // The last one stays as well, for as long as they are here.
  await page.clock.fastForward(45 * 60_000);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await tab(page, /^All/).click();
  await expect(tab(page, "Spot checks")).toHaveCount(0);
});

test("a spot check that ended first shows all the owner wrote, wherever they come from (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  await open(page, d);
  await button(landed(page), /Trim the oscillator$/).click();
  await button(pane(page), "Fail…").click();
  await pane(page).getByLabel("What went wrong").fill("It drifts when warm");
  await pane(page).getByLabel("Bug title").fill("Drift");
  await button(pane(page), "Fail and send back").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  d.reopen(trim.id, "Third");
  await now(page).click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Third reopened SY-1 first");
  await button(bar(page), "Open").click();
  // It has no row any more, so the focus is on what is said of it.
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page).locator(".req-kind")).toHaveText("Spot check");
  await expect(pane(page)).toContainText("Third reopened SY-1.");
  await expect(pane(page)).toContainText("It drifts when warm");
  await expect(pane(page)).toContainText("Bug title: Drift");
  // Closed again and failed for good, the line about the first answer has had its time.
  await meanwhile(page, () => {
    d.act({ type: "review", id: trim.id, note: "Ready", release: true }, 3, "Third");
    d.act({ type: "close", id: trim.id, note: "It holds" }, 4, "Coordinator");
  });
  await button(pane(page), "Open the new check").click();
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("It drifts when warm");
  await button(pane(page), "Fail and send back").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 is back with Third, with bug SY-2.");
  await expect(bar(page)).not.toContainText("Your note is kept.");
});

test("work the owner passed with its whole requirement isn't put before them again (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const need = d.need("Stay in tune", { criteria: [{ text: "From cold" }] });
  const log = d.piece("Log the drift", [need]);
  const trim = d.closed("Trim the oscillator", -120, sent, [need]);
  d.send(log, "Third", -30);
  await open(page, d);
  await expect(landed(page)).toContainText("1 picked for you to look at.");
  await button(landed(page), /Trim the oscillator$/).click();
  await button(pane(page), "Check it whole").click();
  await expect(title(page)).toHaveText("SY-R1 Stay in tune");
  await button(pane(page), "Pass").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-R1 is verified. SY-1 is closed.");
  await expect(tab(page, "Spot checks")).toHaveCount(0);
  await now(page).click();
  const row = landed(page).getByRole("listitem").filter({ hasText: "Trim the oscillator" });
  await expect(row).toContainText("Closed by Coordinator. You checked SY-R1 since.");
  await expect(row).not.toContainText("not checked by you");
  await expect(landed(page)).not.toContainText("picked for you to look at");
  await shot(page, "spot-since");
  // It leads to the work, where they can say something of it still.
  await button(landed(page), /Trim the oscillator$/).click();
  const item = view(page).getByRole("region", { name: "Requests on this item" });
  await expect(item).toContainText("Spot check");
  await button(item, "Pass").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-2 passed. It stays closed.");
  expect(d.sent.at(-1)).toEqual({ type: "close", id: trim.id, request: trim.spot });
});

test("on its item a spot check is answered first, and the whole is a link (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const need = d.need("Stay in tune", { criteria: [{ text: "From cold" }] });
  const log = d.piece("Log the drift", [need]);
  d.closed("Trim the oscillator", -120, sent, [need]);
  d.send(log, "Third", -30);
  await open(page, d);
  const item = await onItem(page, /Trim the oscillator$/);
  await expect(button(item, "Pass")).toHaveClass("primary");
  await expect(button(item, "Check it whole")).toHaveClass("text-link");
});

test("the pictures of a spot check say what became of them (B63)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  const picture = { folder: "SY", name: "SY-1-after.png", digest: "1".padStart(64, "0") };
  d.closed("Trim the oscillator", -120, sent, [], true, [{ ...picture, side: "after" }]);
  await open(page, d);
  await button(landed(page), /Trim the oscillator$/).click();
  // Its work is closed, so nobody is asked to send it again.
  const pictures = pane(page).getByRole("region", { name: "Pictures from Builder" });
  await expect(pictures).toContainText("This picture is gone.");
  await expect(pictures).not.toContainText("again");
  await expect(pictures).toContainText(
    "Hub deletes these 7 days after you answer, or 21 days after the work was closed, unless you keep them.",
  );
});

test("a spot check that waited for three weeks says that its pictures are gone (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const picture = { folder: "SY", name: "SY-1-after.png", digest: "1".padStart(64, "0") };
  d.closed("Trim the oscillator", -120, sent, [], true, [{ ...picture, side: "after" }]);
  await open(page, d, 1280, 21);
  const item = await onItem(page, /Trim the oscillator$/);
  await button(item, "Open the spot check").click();
  const pictures = pane(page).getByRole("region", { name: "Pictures from Builder" });
  await expect(pictures).toContainText(
    "This picture is gone. Hub deletes the pictures of a spot check 21 days after the work was closed.",
  );
  await expect(pictures).not.toContainText("Hub deletes these");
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
