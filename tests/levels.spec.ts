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
  await page.exposeFunction("hubGrants", () => d.grants());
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
      hubGrants: () => Promise<unknown[]>;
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
        access: async () => ({ grants: await hub.hubGrants(), events: [], changes }),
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
    "The 3 pieces waiting for you stay with you, and no agent can close them. Work that has started goes on without a plan.",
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
  await expect(radio(box, "Hands-on")).toHaveAccessibleDescription(
    /^Before an agent starts on a piece of work, it sends you its plan/,
  );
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
  // Closed and opened again at once, before the browser has told the page that it closed.
  await checks(page).click();
  await expect(box).toBeVisible();
  await button(box, "Close").evaluate(async (close: HTMLElement) => {
    const opener = document.querySelector<HTMLElement>(".checks-button");
    close.click();
    // What the page does about one press is done before the next. No frame is drawn in between.
    await null;
    opener?.click();
  });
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
/** Opens Requests from the palette, with no row picked. */
async function openRequests(page: Page) {
  // The page listens for the keys once it has drawn what it loaded.
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  await expect(requests(page)).toBeVisible();
}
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
  await openRequests(page);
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

/* Plans: before an agent starts on work in Hands-on, the owner says go ahead (B63). */

const brief = "Swap the 741 for a TL072 and trim the oscillator again.";
const how = [
  "1. Take out the 741 and fit a TL072 in the same socket.",
  "2. Trim the oscillator from cold.",
  "",
  "You'll hear less hiss, and it holds its pitch after two minutes.",
].join("\n");
const until = "Nobody starts on it until you answer.";
/** A part of the pane, by how it starts. */
const part = (page: Page, starts: RegExp) =>
  pane(page).locator(".req-section").filter({ hasText: starts });
const plan = (page: Page) => part(page, /^The plan/);
const note = (page: Page) => pane(page).getByLabel("What should be different?");
const kind = (page: Page) => pane(page).locator(".req-kind");

test("the owner reads a plan and says go ahead (B63)", async ({ page }) => {
  const d = await desk();
  d.handsOn();
  const sound = d.issue("Sound", { kind: "Epic" });
  const need = d.need("Stay in tune");
  const more = { parent: sound, description: "It drifts by a cent when it warms up." };
  const trim = d.piece("Trim the oscillator", [need], more);
  d.issue("Cut the trimmer's hole", { kind: "Subtask", parent: trim });
  const picture = { folder: "SY", name: "SY-2-before.png", digest: "1".padStart(64, "0") };
  const request = d.plan(trim, brief, how, -20, [{ ...picture, side: "before" }]);
  await open(page, d);
  await expect(now(page)).toHaveAccessibleName("Now, 1 needs you");
  const row = page.locator(".now-row");
  await expect(row).toContainText("Plan");
  await expect(row).toContainText(brief);
  await expect(row).toContainText("Plan for Trim the oscillator");
  await expect(row).not.toContainText("Decide");
  await shot(page, "plan-now");
  await row.click();
  await expect(tab(page, "Decide 1")).toBeVisible();
  await expect(rows(page).first().locator(".inbox-kind")).toHaveText("Plan");
  await expect(kind(page)).toHaveText("Plan");
  await expect(title(page)).toHaveText("Builder wants to start on SY-2");
  await expect(pane(page)).toContainText(brief);
  await expect(plan(page)).toContainText("Take out the 741");
  await expect(plan(page)).toContainText("after two minutes.");
  const work = part(page, /^SY-2, as you wrote it/);
  await expect(work).toContainText("It drifts by a cent when it warms up.");
  await expect(work).toContainText("Part of SY-1 Sound");
  await expect(work).toContainText("For SY-R1 Stay in tune");
  await expect(work).toContainText("Under it: SY-3 “Cut the trimmer's hole”.");
  await expect(pane(page).getByRole("region", { name: "Pictures from Builder" })).toBeVisible();
  const go = button(pane(page), "Go ahead");
  await expect(go).toBeInViewport();
  await expect(go).toHaveAccessibleDescription(`${until} Your go-ahead also covers SY-3 under it.`);
  await shot(page, "plan-pane");

  // Five seconds to take it back, as with any answer.
  await go.click();
  await expect(bar(page)).toContainText("You said go ahead with SY-2. Saving in 5 seconds.");
  await button(bar(page), "Undo").click();
  await expect(go).toBeVisible();
  expect(d.sent).toEqual([]);
  await go.click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Builder can start on SY-2.");
  // No document comes of it, so there is none to open.
  await expect(button(bar(page), "Open the document")).toHaveCount(0);
  expect(d.sent).toEqual([{ type: "answer", id: trim, request, outcome: "answered", choice: 0 }]);
  await expect(rows(page)).toHaveCount(0);

  // The work says so, with the plan to read again, and so does the history.
  await now(page).click();
  const item = await onItem(page, /^SY-2 /);
  await expect(view(page).locator(".owner-check")).toContainText(
    "You said go ahead, so agents don't have to ask again.",
  );
  await expect(item).toContainText("Plan");
  await expect(item).toContainText("you said go ahead");
  await expect(item.getByText(/Take out the 741/)).toBeHidden();
  await item.getByText("The plan", { exact: true }).click();
  await expect(item.getByText(/Take out the 741/)).toBeVisible();
  await expect(amber(item)).toHaveCount(0);
  await shot(page, "plan-item");
  await openPage(page, /^History/);
  await expect(view(page).locator(".project-history")).toContainText("Go ahead");
});

test("a long plan is turned down by keyboard at 360 pixels, with the note beside it (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator", { description: "It drifts." });
  const steps = Array.from(
    { length: 60 },
    (_, i) => `${i + 1}. Measure the pitch again, a little later than before.`,
  );
  const request = d.plan(trim, brief, steps.join("\n"));
  await open(page, d, 360);
  await page.locator(".now-row").focus();
  await page.keyboard.press("Enter");
  // All of it is there, and the answer is in reach from the first line to the last.
  await expect(plan(page)).toContainText("60. Measure");
  await expect(button(pane(page), "Show all")).toHaveCount(0);
  const [go, no] = [button(pane(page), "Go ahead"), button(pane(page), "Not like this…")];
  await rows(page).first().focus();
  await page.keyboard.press("a");
  await expect(go).toBeFocused();
  await expect(go).toBeInViewport();
  await expect(no).toBeInViewport();
  await fits(page, 360, pane(page));
  await shot(page, "plan-360");
  const inside = (scope: Locator) => scope.evaluate((e) => e.getBoundingClientRect().top);
  await page.keyboard.press("Tab");
  await expect(no).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note(page)).toBeFocused();
  await expect(note(page)).toBeInViewport();
  const send = button(pane(page), "Send to Builder");
  await expect(send).toBeInViewport();
  await expect(send).toBeDisabled();
  await expect(pane(page)).toContainText(
    "Nobody starts on SY-1 until you've said go ahead to a new plan.",
  );
  // The plan stays where it is while they write beside it.
  const before = await inside(plan(page));
  await page.keyboard.type("Keep the 741.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("It is the sound of it.");
  expect(await inside(plan(page))).toBe(before);
  await expect(send).toBeEnabled();
  await fits(page, 360, pane(page));
  await shot(page, "plan-note-360");
  // Cancel keeps the words and gives the focus back.
  await button(pane(page), "Cancel").press("Enter");
  await expect(no).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note(page)).toHaveValue("Keep the 741.\nIt is the sound of it.");
  await send.press("Enter");
  await expect(bar(page)).toContainText("You turned down the plan for SY-1. Saving in 5 seconds.");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Builder gets your note.");
  expect(d.sent).toEqual([
    {
      type: "answer",
      id: trim,
      request,
      outcome: "answered",
      choice: 1,
      note: "Keep the 741.\nIt is the sound of it.",
    },
  ]);
  // The next plan says what they wanted different.
  await meanwhile(page, () => d.plan(trim, "Trim it by hand.", how, 2));
  await expect(title(page)).toHaveText("Builder wants to start on SY-1");
  await expect(pane(page)).toContainText("You turned down the last plan and wrote:");
  await expect(pane(page)).toContainText("It is the sound of it.");
  await fits(page, 360, pane(page));
});

test("a go-ahead never counts for work that was changed after the plan was sent (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  d.plan(trim, brief, how);
  await open(page, d);
  await page.locator(".now-row").click();
  await button(pane(page), "Not like this…").click();
  await note(page).fill("Keep the 741.");
  // Changed while they write: what they had stays, and says why there is nothing to answer.
  await meanwhile(page, () => d.reword(trim, "Trim the oscillator and the filter"));
  await expect(kind(page)).toHaveText("Plan");
  await expect(title(page)).toHaveText(brief);
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText(
    "Coordinator changed SY-1 after this plan was sent, so it no longer counts.",
  );
  await expect(pane(page)).toContainText("Keep the 741.");
  await expect(button(pane(page), "Go ahead")).toHaveCount(0);
  await meanwhile(page, () => d.plan(trim, "Trim both by hand.", how, 2));
  await button(pane(page), "Open the new plan").click();
  await expect(pane(page)).toContainText("Trim both by hand.");
  await expect(pane(page)).toContainText(
    "Coordinator changed SY-1 after the last plan, so this one takes its place.",
  );
  await expect(note(page)).toHaveValue("Keep the 741.");
  await expect(note(page)).toHaveAccessibleDescription("You wrote this about the last plan.");
  await note(page).fill("Keep the 741, and only by hand.");
  await expect(pane(page)).not.toContainText("You wrote this about the last plan.");
  await button(pane(page), "Cancel").click();

  // Changed in the five seconds after Go ahead: nothing is saved, and the bar leads to the new plan.
  await button(pane(page), "Go ahead").click();
  await expect(bar(page)).toContainText("You said go ahead with SY-1. Saving in 5 seconds.");
  d.reword(trim, "Trim everything", 3);
  d.plan(trim, "Trim all of it.", how, 4);
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText(
    "Coordinator changed SY-1 after this plan was sent, so your answer wasn't saved.",
  );
  await button(bar(page), "Open the new plan").click();
  await expect(pane(page)).toContainText("Trim all of it.");
  await button(pane(page), "Go ahead").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Builder can start on SY-1.");
  await expect(bar(page)).not.toContainText("wasn't saved");
});

test("what the owner reads can't be swapped, though they touched nothing (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  d.plan(trim, brief, how);
  await open(page, d);
  await openRequests(page);
  await expect(title(page)).toHaveText("Builder wants to start on SY-1");
  // The same plan but for one line, for work the agent has given another title.
  await meanwhile(page, () => {
    d.reword(trim, "Trim the oscillator.", 1, "Builder");
    d.plan(trim, brief, `${how}\n3. Replace the power board as well.`, 1);
  });
  await expect(pane(page)).toContainText(
    "Builder changed SY-1 after this plan was sent, so it no longer counts.",
  );
  await expect(button(pane(page), "Go ahead")).toHaveCount(0);
  await button(pane(page), "Open the new plan").click();
  await expect(plan(page)).toContainText("Replace the power board");
  await expect(button(pane(page), "Go ahead")).toBeVisible();
});

test("a check that is sent again doesn't replace the one that shows (B63)", async ({ page }) => {
  const d = await desk();
  const trim = d.issue("Trim the oscillator");
  d.send(trim, "Builder", -20, sent);
  await open(page, d);
  await openRequests(page);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  // Builder takes it up again and sends something else.
  const changed = "It has another power board.";
  await meanwhile(page, () => d.send(trim, "Builder", 2, { ...sent, changed }));
  await expect(pane(page)).not.toContainText("another power board");
  await expect(button(pane(page), "Pass")).toHaveCount(0);
  await button(pane(page), "Open the new check").click();
  await expect(pane(page)).toContainText("another power board");
  await expect(button(pane(page), "Pass")).toBeVisible();
});

for (const width of [1280, 360])
  test(`a double-click on a no opens the note, with the focus in it, at ${width} pixels (B63)`, async ({
    page,
  }) => {
    const d = await desk();
    d.send(d.issue("Tune the filter"), "Builder", -60, sent);
    d.handsOn(-50);
    d.plan(d.issue("Trim the oscillator"), brief, how);
    await open(page, d, width);
    await page.locator(".now-row").filter({ hasText: brief }).click();
    // The second press lands on whatever the first one brought there: often Cancel, which stays put.
    await button(pane(page), "Not like this…").dblclick();
    await expect(note(page)).toBeFocused();
    await page.keyboard.type("Keep the 741.");
    await expect(note(page)).toHaveValue("Keep the 741.");
    // The other way round it closes the form and opens nothing.
    await button(pane(page), "Cancel").dblclick();
    await expect(note(page)).toHaveCount(0);
    await expect(button(pane(page), "Go ahead")).toBeVisible();
    await rows(page).filter({ hasText: "Tune the filter" }).click();
    await expect(title(page)).toHaveText(/Tune the filter$/);
    await button(pane(page), "Fail…").dblclick();
    const wrong = pane(page).getByLabel("What went wrong");
    await expect(wrong).toBeFocused();
    await page.keyboard.type("It clicks.");
    await expect(wrong).toHaveValue("It clicks.");
    await button(pane(page), "Cancel").dblclick();
    await expect(wrong).toHaveCount(0);
    await expect(button(pane(page), "Pass")).toBeVisible();
    expect(d.sent).toEqual([]);
  });

test("the text fades out above the answer while there is more of a plan to read (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const steps = Array.from({ length: 80 }, (_, i) => `${i + 1}. Measure the pitch again.`);
  d.plan(d.issue("Trim the oscillator"), brief, steps.join("\n"));
  await open(page, d);
  await page.locator(".now-row").click();
  const fade = () =>
    pane(page)
      .locator(".whole-answer")
      .evaluate((e) => getComputedStyle(e, "::before").opacity);
  await expect.poll(fade).toBe("1");
  await shot(page, "plan-more");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(fade).toBe("0");
});

test("a plan says what an agent did to the work, also when that is only its title (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const jack = d.issue("Fit the jack");
  d.reword(jack, "Fit the jack and drop the filter", -30, "Builder");
  d.plan(jack, brief, how);
  await open(page, d);
  await page.locator(".now-row").click();
  const work = part(page, /^SY-1, as Builder changed it/);
  await expect(work).toContainText(
    "It has no description, only the title “Fit the jack and drop the filter”.",
  );
});

test("a note on a plan that was answered in another window stands where it was (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  const request = d.plan(trim, brief, how);
  await open(page, d);
  await page.locator(".now-row").click();
  await button(pane(page), "Not like this…").click();
  await note(page).fill("Keep the 741.");
  const no = { outcome: "answered" as const, choice: 1, note: "Not now." };
  await meanwhile(page, () => {
    d.act({ type: "answer", id: trim, request, ...no }, 1);
    d.plan(trim, "Trim it by hand.", how, 2);
  });
  await expect(pane(page)).toContainText("You turned this plan down.");
  await expect(pane(page)).not.toContainText("Your note is kept.");
  await expect(part(page, /^Your note/)).toContainText("Keep the 741.");
  await button(pane(page), "Open the new plan").click();
  await expect(pane(page)).toContainText("Trim it by hand.");
  await expect(pane(page)).toContainText("Not now.");
  await expect(note(page)).toHaveCount(0);
});

test("a plan the owner no longer has to answer says so, and can still be (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  const cut = d.issue("Cut the trimmer's hole", { kind: "Subtask", parent: trim });
  d.plan(trim, brief, how);
  await open(page, d);
  // The panel of the work it covers leads to it.
  await onItem(page, /^SY-2 /);
  const line = view(page).locator(".owner-check");
  await expect(line).toContainText(
    "Nobody starts on this until you've answered the plan for SY-1.",
  );
  await button(line, "Read the plan").click();
  await expect(title(page)).toHaveText("Builder wants to start on SY-1");
  await expect(pane(page)).toContainText(until);
  await meanwhile(page, () => d.act({ type: "level", level: "checkpoints" }, 1));
  await expect(pane(page)).toContainText(
    "You check less here now, so an agent may start without your answer.",
  );
  await expect(pane(page)).not.toContainText(until);
  // Started by the owner themselves, there is nothing left to answer.
  await meanwhile(page, () => d.move(trim, "Doing", 2));
  await expect(pane(page)).toContainText("You started SY-1, so this plan needs no answer.");
  expect(cut).toBeTruthy();
  expect(d.sent).toEqual([]);
});

test("the dialog says what becomes of a plan that waits (B63)", async ({ page }) => {
  const d = await desk();
  d.handsOn();
  d.plan(d.issue("Trim the oscillator"), brief, how);
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const box = dialog(page);
  await expect(radio(box, "Hands-on")).toHaveAccessibleDescription(
    /^Before an agent starts on a piece of work, it sends you its plan and waits for your go-ahead\./,
  );
  await expect(waits(page)).toBeEmpty();
  await radio(box, "Delegated").check();
  await expect(waits(page)).toHaveText(
    "The plan waiting for you stays with you, but an agent may start without your answer.",
  );
});

/* Coordinators: in Delegated they check finished work first, and the owner may at any time (B63). */

const needs = (page: Page) => page.getByRole("region", { name: /^Needs you/ });
/** The quiet line about finished work nobody came for, on Now and on a project's page. */
const left = (page: Page) => page.locator(".left-waiting");
const accept = (page: Page) => button(pane(page), "Accept as Done");
const sendBack = (page: Page) => button(pane(page), "Return for corrections…");
const change = (page: Page) => pane(page).getByLabel("What has to change");
const nothing = "An agent that coordinates the others can check this. Nothing for you to do.";
const anytime = "You can accept it or return it yourself at any time.";
/** A project left to a coordinator, which is connected, with one piece that waits for it. */
async function leftToAgents(titles = ["Trim the oscillator"]) {
  const d = await desk();
  d.delegate();
  d.connect();
  const ids = titles.map((title) => d.issue(title));
  const checks = ids.map((id, i) => d.send(id, "Builder", -60 + i, sent));
  return { d, ids, checks };
}

test("finished work waits for a coordinator without asking for the owner (B63)", async ({
  page,
}) => {
  const { d, ids, checks: sentIn } = await leftToAgents();
  await open(page, d);
  await expect(now(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(needs(page)).toContainText("Nothing is waiting on you.");
  await expect(left(page)).toHaveCount(0);
  await openRequests(page);
  await expect(tab(page, "All 0")).toBeVisible();
  await tab(page, /^Agent reviews/).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Waiting for a coordinator");
  await rows(page).first().click();
  await expect(kind(page)).toHaveText("Waiting for a coordinator");
  await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
  await expect(pane(page)).toContainText(nothing);
  await expect(pane(page)).toContainText(anytime);
  await expect(pane(page)).toContainText("What changedThe trimmer sits on the board.");
  await expect(amber(requests(page))).toHaveCount(0);
  await shot(page, "coordinator-pane");

  // On the project's page nothing asks for them either.
  await now(page).click();
  await openProject(page);
  await expect(left(page)).toHaveCount(0);
  await expect(amber(view(page))).toHaveCount(0);

  // The coordinator did part of it with a helper, and says so. The owner reads it as its word.
  await meanwhile(page, () => {
    const [id = "", request = ""] = [ids[0], sentIn[0]];
    d.act({ type: "return", id, request, note: "It hums" }, -30, "Coordinator");
    const own = d.send(id, "Coordinator", -20, sent);
    const close = { type: "close", id, request: own, note: "Tried it", doneBy: "code-review" };
    d.act(close as Parameters<typeof d.act>[0], -10, "Coordinator");
  });
  await now(page).click();
  await expect(landed(page).getByRole("listitem")).toContainText(
    "Closed by Coordinator, not checked by you. It says “code-review” did the work",
  );
});

test("after a day a quiet row on Now and the project page leads to it (B63)", async ({ page }) => {
  const { d } = await leftToAgents(["Trim the oscillator", "Tune the filter"]);
  await open(page, d, 1280, 2);
  const late = "2 finished pieces have waited more than a day for a coordinator.";
  await expect(left(page)).toHaveText(`${late} Look at them`);
  // It is no need of the owner's: apart from the list, in no count, and never amber.
  await expect(needs(page).locator(".left-waiting")).toBeVisible();
  await expect(needs(page)).toContainText("Nothing is waiting on you.");
  await expect(now(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(needs(page).getByRole("listitem")).toHaveCount(0);
  await expect(amber(needs(page))).toHaveCount(0);
  await shot(page, "coordinator-left");
  await button(left(page), "Look at them").click();
  await expect(tab(page, /^Agent reviews/)).toHaveAttribute("aria-pressed", "true");
  // The oldest is open, and both say how it stands.
  await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
  await expect(pane(page)).toContainText("No coordinator has come for this in more than a day.");
  await expect(rows(page)).toHaveCount(2);
  for (const row of [rows(page).nth(0), rows(page).nth(1)])
    await expect(row).toContainText("No coordinator for over a day");
  await expect(amber(requests(page))).toHaveCount(0);

  // The same line on its project, and on no other.
  await now(page).click();
  await openProject(page);
  await expect(left(page)).toHaveText(`${late} Look at them`);
  await shot(page, "coordinator-left-project");
  await now(page).click();
  await openProject(page, "Radio");
  await expect(left(page)).toHaveCount(0);
  await now(page).click();

  // Nobody is connected any more, which is what counts then.
  await meanwhile(page, () => d.connect(false));
  await expect(left(page)).toHaveText(
    "2 finished pieces wait for a coordinator, and no agent that could check them is connected. Look at them",
  );
  // Where the owner checks more now, it is theirs by the level.
  await meanwhile(page, () => d.act({ type: "level", level: "hands-on" }, 1));
  await expect(left(page)).toHaveText(
    "A coordinator still has 2 finished pieces that are yours to check. Look at them",
  );
  await openProject(page);
  await button(left(page), "Look at them").click();
  await expect(pane(page)).toContainText("Only you can finish work here.");
  await expect(rows(page).first()).toContainText("Yours to check");
});

test("the quiet line stands above a long list, and the keys go by it (B63)", async ({ page }) => {
  const { d } = await leftToAgents();
  // Finished work the owner has to check, under which the line would else be buried.
  d.act({ type: "level", level: "checkpoints" }, -40);
  const mine = ["Tune the filter", "Fit the jack", "Label the knob"].map((title) => d.issue(title));
  for (const [i, id] of mine.entries()) d.send(id, "Builder", -30 + i, sent);
  await open(page, d);
  await expect(now(page)).toHaveAccessibleName("Now, 3 need you");
  await expect(left(page)).toHaveText(
    "A coordinator still has 1 finished piece that is yours to check. Look at it",
  );
  const list = needs(page).getByRole("listitem");
  await expect(list).toHaveCount(3);
  // First the filters, then the line, then the list: as it reads, and as Tab goes.
  const filters = needs(page).getByRole("navigation", { name: "Needs you filters" });
  await filters.getByRole("button").last().focus();
  await page.keyboard.press("Tab");
  await expect(button(left(page), "Look at it")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(list.nth(0).getByRole("button")).toBeFocused();
  await page.keyboard.press("j");
  await expect(list.nth(1).getByRole("button")).toBeFocused();
  await page.keyboard.press("k");
  await page.keyboard.press("k");
  await expect(list.nth(0).getByRole("button")).toBeFocused();
  await shot(page, "coordinator-left-long");
});

test("nothing says that nobody is connected before Hub knows it (B63)", async ({ page }) => {
  const { d } = await leftToAgents();
  d.connect(false);
  d.silent = true;
  await open(page, d);
  const gone =
    "1 finished piece waits for a coordinator, and no agent that could check it is connected. Look at it";
  const none = "No agent with full access is connected now, so finished work comes to you.";
  await expect(needs(page)).toContainText("Nothing is waiting on you.");
  await expect(left(page)).toHaveCount(0);
  await openRequests(page);
  await tab(page, /^Agent reviews/).click();
  await expect(rows(page).first()).toContainText("Waiting for a coordinator");
  await expect(pane(page)).toContainText(nothing);
  await now(page).click();
  await openProject(page);
  await checks(page).click();
  await expect(radio(dialog(page), "Delegated")).toBeChecked();
  await expect(dialog(page)).not.toContainText(none);
  await button(dialog(page), "Cancel").click();
  await expect(left(page)).toHaveCount(0);

  // Hub answers, and now it is known.
  await meanwhile(page, () => {
    d.silent = false;
  });
  await expect(left(page)).toHaveText(gone);
  await checks(page).click();
  await expect(dialog(page)).toContainText(none);
  await button(dialog(page), "Cancel").click();
  await now(page).click();
  await expect(left(page)).toHaveText(gone);
});

test("work on hold says so, and blames no coordinator for it (B63)", async ({ page }) => {
  const { d, ids } = await leftToAgents();
  const id = ids[0] ?? "";
  // An agent can put it on hold too, which must not take it out of the owner's sight.
  d.act({ type: "hold", id, reason: "Waiting for parts" }, -30, "Third");
  await open(page, d, 1280, 2);
  await expect(left(page)).toHaveText(
    "1 finished piece is on hold, so no coordinator can check it. Look at it",
  );
  await button(left(page), "Look at it").click();
  await expect(rows(page).first()).toContainText("On hold: Waiting for parts");
  await expect(pane(page)).toContainText("On hold: Waiting for parts");
  await expect(pane(page)).toContainText("A coordinator can check this once the hold is lifted.");
  await expect(pane(page)).toContainText("You can return it yourself at any time.");
  await expect(pane(page)).not.toContainText(anytime);
  await expect(requests(page)).not.toContainText(/No coordinator|than a day/);
  await expect(accept(page)).toBeDisabled();
  await shot(page, "coordinator-held");
  await sendBack(page).click();
  await change(page).fill("Fit the parts first");
  await button(pane(page), "Return for corrections").click();
  await page.clock.runFor(5200);
  expect(d.sent.at(-1)).toMatchObject({ type: "return", id, note: "Fit the parts first" });
});

test("the owner takes it themselves (B63)", async ({ page }) => {
  const {
    d,
    ids,
    checks: sentIn,
  } = await leftToAgents(["Trim the oscillator", "Tune the filter", "Label the jack"]);
  await open(page, d, 1280, 2);
  await button(left(page), "Look at them").click();
  // Accepted while the worker may still hold it, with five seconds to take it back.
  await accept(page).click();
  await expect(bar(page)).toContainText("SY-1 accepted. Saving in 5 seconds.");
  await expect(pane(page)).toContainText("Your answer is being saved.");
  await button(bar(page), "Undo").click();
  await expect(accept(page)).toBeVisible();
  expect(d.sent).toEqual([]);
  await accept(page).click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 accepted and closed.");
  expect(d.sent).toEqual([{ type: "close", id: ids[0], request: sentIn[0] }]);

  // The next one goes back, with what has to change and no bug.
  await expect(title(page)).toHaveText("SY-2 Tune the filter");
  await sendBack(page).click();
  await expect(change(page)).toBeFocused();
  await expect(button(pane(page), "Return for corrections")).toBeDisabled();
  await expect(pane(page)).toContainText("Sends SY-2 back to Builder.");
  await button(pane(page), "Cancel").click();
  await expect(sendBack(page)).toBeFocused();
  await sendBack(page).click();
  await change(page).fill("It clicks when I turn it");
  await shot(page, "coordinator-return");
  await button(pane(page), "Return for corrections").click();
  await expect(bar(page)).toContainText("SY-2 returned. Saving in 5 seconds.");
  await page.clock.runFor(5200);
  const back = { type: "return", id: ids[1], request: sentIn[1] };
  expect(d.sent.at(-1)).toEqual({ ...back, note: "It clicks when I turn it" });

  // A coordinator leaves the last one to them while they write. What they had goes along.
  await expect(title(page)).toHaveText("SY-3 Label the jack");
  await sendBack(page).click();
  await change(page).fill("The label is crooked");
  await meanwhile(page, () => {
    const hand = { type: "answer", id: ids[2], request: sentIn[2], outcome: "approved" };
    const note = "I can't tell which side is up.";
    d.act({ ...hand, note } as Parameters<typeof d.act>[0], 2, "Coordinator");
  });
  await expect(pane(page)).toContainText("Coordinator looked at this and left it to you.");
  await button(pane(page), "Open the new check").click();
  await expect(kind(page)).toHaveText("Check this work");
  await expect(pane(page)).toContainText("Coordinator looked at this and left it to you.");
  await expect(pane(page)).toContainText("Coordinator's noteI can't tell which side is up.");
  await expect(pane(page).getByText("I can't tell which side is up.")).toHaveCount(1);
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("The label is crooked");
  await expect(now(page)).toHaveAccessibleName("Now, 1 needs you");
  await shot(page, "coordinator-handed");
  await now(page).click();
  // What they accepted is their own word: nobody asks for a second look.
  const row = landed(page).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Trim the oscillator");
  await expect(row).toContainText("Closed by you");
});

test("an open bug and a problem reported since are read before the owner accepts (B63)", async ({
  page,
}) => {
  const { d, ids, checks: sentIn } = await leftToAgents();
  const id = ids[0] ?? "";
  // They took an earlier round over and failed it. Its bug is still open.
  d.act({ type: "answer", id, request: sentIn[0] ?? "", outcome: "approved" }, -50);
  const mine = d.p.history.at(-1)?.work;
  const verify = mine?.type === "answer" ? mine.resolve?.[0]?.next : undefined;
  const bug = { id: crypto.randomUUID(), title: "It hums" };
  d.act({ type: "return", id, request: verify ?? "", note: "It hums", bug }, -45);
  d.send(id, "Builder", -40, sent);
  await open(page, d, 1280, 2);
  await button(left(page), "Look at it").click();
  await expect(pane(page)).toContainText("It hums");
  await expect(pane(page)).toContainText("Stays open");
  await expect(accept(page)).toBeEnabled();
  await meanwhile(page, () => d.trouble(id, "Builder", 2));
  await expect(accept(page)).toHaveAttribute("aria-disabled", "true");
  await expect(accept(page)).toHaveAccessibleDescription(/reported/);
  await accept(page).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await button(pane(page), "Show what changed").click();
  await expect(accept(page)).not.toHaveAttribute("aria-disabled", "true");
  await accept(page).click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 accepted and closed.");
  await now(page).click();
  await openProject(page);
  await openPage(page, /^All work/);
  await expect(button(view(page), /It hums/)).toBeVisible();
});

test("accepting the last piece leads to its requirement, which still needs a check (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const need = d.need("Stay in tune");
  const [trim = "", log = ""] = ["Trim the oscillator", "Log the drift"].map((title) =>
    d.piece(title, [need]),
  );
  d.send(trim, "Builder", -60, sent);
  await open(page, d);
  const on = await onItem(page, /Trim the oscillator/);
  await expect(on).toContainText("Part of SY-R1, 0 of 2 pieces done.");
  await expect(button(on, "Accept as Done")).toBeVisible();
  await now(page).click();
  await openRequests(page);
  await tab(page, /^Agent reviews/).click();
  // One of two: what it is part of, as on any check, and nothing more.
  await expect(pane(page)).toContainText("Part of SY-R1, 0 of 2 pieces done.");
  await expect(button(pane(page), "Open SY-R1")).toBeVisible();
  await expect(accept(page)).toHaveAccessibleDescription("");
  // The other one is finished, and then this is the last.
  await meanwhile(page, () => d.move(log, "Done", 1));
  const last =
    "This may be the last piece of SY-R1. If you accept it, SY-R1 still needs your check.";
  await expect(pane(page)).toContainText("Part of SY-R1, 1 of 2 pieces done.");
  await expect(pane(page)).toContainText(last);
  await expect(accept(page)).toHaveAccessibleDescription(last);
  await now(page).click();
  await onItem(page, /Trim the oscillator/);
  await expect(on).toContainText("Part of SY-R1, 1 of 2 pieces done.");
  await expect(on).toContainText(last);
  await expect(button(on, "Accept as Done")).toHaveAccessibleDescription(last);
  await now(page).click();
  await button(left(page), "Look at it").click();
  await expect(pane(page)).toContainText(
    "Only you can finish this, since it may be the last piece",
  );
  await shot(page, "coordinator-last");
  // Returning it leaves nothing of the kind to say.
  await sendBack(page).click();
  await expect(change(page)).toBeFocused();
  await expect(pane(page)).not.toContainText(last);
  await button(pane(page), "Cancel").click();
  await expect(pane(page)).toContainText(last);
  // Nor does a hold, under which it can't be accepted.
  await meanwhile(page, () => d.act({ type: "hold", id: trim, reason: "Waiting for parts" }, 2));
  await expect(accept(page)).toBeDisabled();
  await expect(pane(page)).toContainText("On hold: Waiting for parts");
  await expect(pane(page)).not.toContainText(last);
  await meanwhile(page, () => d.act({ type: "unhold", id: trim }, 3));
  await expect(accept(page)).toBeEnabled();
  await accept(page).click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 accepted and closed. SY-R1 still needs your check.");
  await button(bar(page), "Check it").click();
  await expect(view(page).locator("#requirement")).toContainText("Stay in tune");
  await expect(view(page)).toContainText("All its work is done, but you haven't checked it.");
  await expect(button(view(page), "I've checked it")).toBeVisible();
});

test("a check that goes to a coordinator while its answer waits leads there with the note (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const [trim = "", knob = ""] = ["Trim the oscillator", "Label the knob"].map((title) =>
    d.issue(title),
  );
  for (const [i, id] of [trim, knob].entries()) d.send(id, "Builder", -60 + i, sent);
  // Nobody could check them, so they are the owner's. Now somebody could.
  d.connect();
  /** The owner takes it back in another window, and Builder sends it once more. */
  const again = (id: string) => () => {
    d.move(id, "Doing", 1);
    d.send(id, "Builder", 2, { ...sent, changed: "It is quieter now." });
  };
  await open(page, d);
  await openRequests(page);
  await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
  await button(pane(page), "Fail…").click();
  await pane(page).getByLabel("What went wrong").fill("It hums at 50 Hz");
  await button(pane(page), "Fail and send back").click();
  await expect(bar(page)).toContainText("SY-1 failed. Saving in 5 seconds.");
  await meanwhile(page, again(trim));
  await page.clock.runFor(1000);
  const moved = "for review again, this time to a coordinator, so your answer wasn't saved.";
  await expect(bar(page)).toContainText(`Builder sent SY-1 ${moved} Your note is kept.`);
  await shot(page, "coordinator-instead");
  await button(bar(page), "Open the new check").click();
  await expect(kind(page)).toHaveText("Waiting for a coordinator");
  await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
  await expect(change(page)).toHaveValue("It hums at 50 Hz");
  await button(pane(page), "Return for corrections").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 is back with Builder.");
  expect(d.sent.at(-1)).toMatchObject({ type: "return", id: trim, note: "It hums at 50 Hz" });

  // A Pass has nothing to take along, and the pane that is still open says the same.
  await now(page).click();
  await button(needs(page), /Label the knob/).click();
  await expect(kind(page)).toHaveText("Check this work");
  await meanwhile(page, again(knob));
  await expect(pane(page)).toContainText(
    "Builder sent SY-2 for review again, this time to a coordinator.",
  );
  await button(pane(page), "Open the new check").click();
  await expect(kind(page)).toHaveText("Waiting for a coordinator");
  await expect(pane(page)).toContainText("What changedIt is quieter now.");
  await expect(accept(page)).toBeEnabled();
});

test("a double click accepts one piece, and opens the form to return one (B63)", async ({
  page,
}) => {
  const { d, ids } = await leftToAgents(["Trim the oscillator", "Tune the filter", "Fit the jack"]);
  await open(page, d, 1280, 2);
  await button(left(page), "Look at them").click();
  await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
  await accept(page).dblclick();
  await expect(bar(page)).toContainText("SY-1 accepted. Saving in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 accepted and closed.");
  // The second press answered nothing, whatever stood under it by then.
  await expect(title(page)).toHaveText("SY-2 Tune the filter");
  await expect(accept(page)).toBeEnabled();
  await page.clock.runFor(6000);
  expect(d.sent.map((one) => (one as { id: string }).id)).toEqual([ids[0]]);

  await sendBack(page).dblclick();
  await expect(change(page)).toBeFocused();
  await expect(button(pane(page), "Return for corrections")).toBeVisible();
  await change(page).fill("It clicks");
  await button(pane(page), "Return for corrections").dblclick();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-2 is back with Builder.");
  await expect(title(page)).toHaveText("SY-3 Fit the jack");
  await expect(sendBack(page)).toBeVisible();
  await page.clock.runFor(6000);
  expect(d.sent.map((one) => (one as { id: string }).id)).toEqual(ids.slice(0, 2));
});

test("long titles and names fit at 360 pixels, while it waits and once it is closed (B63)", async ({
  page,
}) => {
  const long = "T".repeat(150);
  const { d, ids, checks: sentIn } = await leftToAgents([long]);
  await open(page, d, 360, 2);
  await expect(left(page)).toBeVisible();
  await fits(page, 360);
  await button(left(page), "Look at it").click();
  await expect(title(page)).toContainText(long);
  await fits(page, 360, pane(page));
  // What the row is about can be read whole.
  const line = rows(page).first().locator(".inbox-line");
  await expect(line).toHaveText("No coordinator for over a day");
  expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await sendBack(page).click();
  await expect(change(page)).toBeFocused();
  await fits(page, 360, pane(page));
  await shot(page, "coordinator-long");

  // The coordinator does the rest with a helper of a long name, and closes it.
  const helper = "W".repeat(40);
  await meanwhile(page, () => {
    const [id = "", request = ""] = [ids[0], sentIn[0]];
    const later = 2 * 1440;
    d.act({ type: "return", id, request, note: "It hums" }, later + 1, "Coordinator");
    const own = d.send(id, "Coordinator", later + 2, sent);
    const close = { type: "close", id, request: own, note: "Tried it", doneBy: helper };
    d.act(close as Parameters<typeof d.act>[0], later + 3, "Coordinator");
  });
  await page.clock.fastForward("05:00");
  await now(page).click();
  const row = landed(page).getByRole("listitem");
  await expect(row).toContainText(`It says “${helper}” did the work`);
  await fits(page, 360);
  await shot(page, "coordinator-long-landed");
  await button(row, new RegExp(long)).click();
  const history = view(page).getByRole("article").filter({ hasText: helper });
  await expect(history).toBeVisible();
  await fits(page, 360);
  await shot(page, "coordinator-long-history");
});

test("work that waits for a coordinator is settled on its own page too (B63)", async ({ page }) => {
  const { d, ids, checks: sentIn } = await leftToAgents();
  await open(page, d);
  const on = await onItem(page, /Trim the oscillator/);
  await expect(on).toContainText("waiting for a coordinator");
  await expect(view(page).locator(".owner-check p")).toHaveText("Another agent may close this.");
  await expect(button(on, "Accept as Done")).toHaveCount(1);
  // The panel's own two buttons would settle it without naming what was read.
  await expect(button(view(page), "Accept as Done")).toHaveCount(1);
  await expect(button(view(page), "Return for corrections")).toHaveCount(0);
  await button(on, "Accept as Done").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("SY-1 accepted and closed.");
  expect(d.sent).toEqual([{ type: "close", id: ids[0], request: sentIn[0] }]);
});

test("a spot check and a check of the whole say what a coordinator said of the work (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const own = d.issue("Label the jack");
  const request = d.send(own, "Coordinator", -200, sent);
  d.judged = { ...d.judged, pick: true };
  const close = { type: "close", id: own, request, note: "Tried it", doneBy: "code-review" };
  d.act(close as Parameters<typeof d.act>[0], -190, "Coordinator");
  d.judged = { ...d.judged, pick: false };
  // Two pieces for one requirement, which the coordinator leaves to the owner one by one.
  const need = d.need("Stay in tune");
  const made = ["Trim the oscillator", "Log the drift"].map((title) => d.piece(title, [need]));
  const leave = (n: number, minutes: number, note: string) => {
    const id = made[n] ?? "";
    const request = d.send(id, "Builder", minutes, sent);
    const hand = { type: "answer", id, request, outcome: "approved", note };
    d.act(hand as Parameters<typeof d.act>[0], minutes + 5, "Coordinator");
  };
  leave(0, -60, "I can't hear");
  leave(1, -40, "No log came");
  await open(page, d);
  await button(landed(page), /Label the jack$/).click();
  await expect(pane(page)).toContainText(
    "Coordinator closed this without your check. It says “code-review” did the work. Hub picked it for you to look at.",
  );
  await now(page).click();
  await button(needs(page), /Stay in tune/).click();
  const piece = pane(page).locator(".whole-piece").filter({ hasText: "Trim the oscillator" });
  await piece.locator("summary").first().click();
  await expect(piece).toContainText("Coordinator looked at this and left it to you.");
  await expect(piece).toContainText("Coordinator's noteI can't hear");
  await expect(piece.getByText("I can't hear")).toHaveCount(1);
});

test("a work session says who has the work, and who did it, as the rest of the page does (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const [trim, jack] = ["Trim the oscillator", "Label the jack"].map((title) => d.issue(title));
  if (!trim || !jack) throw Error("No work");
  d.session(-100, 120, [
    [trim, "Builder"],
    [jack, "Coordinator"],
  ]);
  d.send(trim, "Builder", -60, sent);
  const own = d.send(jack, "Coordinator", -40, sent);
  const close = { type: "close", id: jack, request: own, note: "Tried it", doneBy: "code-review" };
  d.act(close as Parameters<typeof d.act>[0], -30, "Coordinator");
  await open(page, d);
  await openProject(page);
  const panel = view(page).getByRole("region", { name: "Work session", exact: true });
  await expect(panel.getByRole("region", { name: "In review" })).toContainText(
    "Waiting for a coordinator",
  );
  await expect(amber(panel)).toHaveCount(0);
  await shot(page, "coordinator-session");
  await page.clock.fastForward("30:00");
  const last = view(page).getByRole("region", { name: "Last work session" });
  await button(last, "Show closing handoff").click();
  const waiting = last.getByRole("region", { name: "Delivered, not checked yet" });
  await expect(waiting).toContainText("Waiting for a coordinator");
  await expect(waiting).not.toContainText("Waits for your");
  const closed = last.getByRole("region", { name: "Closed by an agent, not checked by you" });
  await expect(closed).toContainText("It says “code-review” did the work");
});

test("the dialog says when no agent could check (B63)", async ({ page }) => {
  const { d } = await leftToAgents();
  d.connect(false);
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const box = dialog(page);
  const none = "No agent with full access is connected now, so finished work comes to you.";
  await expect(radio(box, "Delegated")).toBeChecked();
  await expect(radio(box, "Delegated")).toHaveAccessibleDescription(
    /^An agent that coordinates the others checks finished work first, then closes it or sends it back\./,
  );
  await expect(box.getByRole("status").filter({ hasText: none })).toBeVisible();
  await shot(page, "dialog-nobody");
  // Leaving it says what becomes of the work that waits, before anything is saved.
  await radio(box, "Checkpoints").check();
  await expect(box).not.toContainText(none);
  await expect(waits(page)).toHaveText(
    "1 finished piece waits for a coordinator, which may still close it if it's small, and leaves it to you if not. Until then Now shows it to you.",
  );
  await shot(page, "dialog-leaving");
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("Your checks: Checkpoints");
  await expect(left(page)).toHaveText(
    "A coordinator still has 1 finished piece that is yours to check. Look at it",
  );
  // A coordinator connects, and the dialog promises what will happen then.
  await meanwhile(page, () => d.connect());
  await checks(page).click();
  await radio(box, "Delegated").check();
  await expect(box).not.toContainText(none);
  await button(box, "Cancel").click();

  // Settings say the same of the default.
  await meanwhile(page, () => d.connect(false));
  const all = await openSettings(page);
  await expect(all).not.toContainText(none);
  await radio(all, "Delegated").check();
  await expect(all.getByRole("status").filter({ hasText: none })).toBeVisible();
  await shot(page, "settings-nobody");
});

for (const width of [1280, 360])
  test(`the owner gets to it and settles it by keyboard at ${width} pixels (B63)`, async ({
    page,
  }) => {
    const { d, ids, checks: sentIn } = await leftToAgents(["Trim the oscillator", "Tune it"]);
    await open(page, d, width, 2);
    await expect(left(page)).toBeVisible();
    await fits(page, width);
    await button(left(page), "Look at them").focus();
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveText("SY-1 Trim the oscillator");
    await fits(page, width, pane(page));
    await shot(page, `coordinator-${width}`);
    await rows(page).first().focus();
    await page.keyboard.press("j");
    await expect(title(page)).toHaveText("SY-2 Tune it");
    await page.keyboard.press("k");
    await page.keyboard.press("a");
    await expect(accept(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(bar(page)).toContainText("SY-1 accepted. Saving in 5 seconds.");
    await page.clock.runFor(5200);
    await expect(title(page)).toHaveText("SY-2 Tune it");
    await rows(page).first().focus();
    await page.keyboard.press("d");
    await expect(change(page)).toBeFocused();
    await page.keyboard.type("Too quiet");
    await fits(page, width, pane(page));
    await button(pane(page), "Return for corrections").press("Enter");
    await expect(bar(page)).toContainText("SY-2 returned. Saving in 5 seconds.");
    await page.clock.runFor(5200);
    expect(d.sent).toEqual([
      { type: "close", id: ids[0], request: sentIn[0] },
      { type: "return", id: ids[1], request: sentIn[1], note: "Too quiet" },
    ]);
    // Nothing waits now, and focus still has a place.
    await expect(rows(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await now(page).click();
    await expect(left(page)).toHaveCount(0);
  });
