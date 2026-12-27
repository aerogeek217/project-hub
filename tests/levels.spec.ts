import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { part as agentsPart, lineOf, overview, unchecked } from "./fixtures/agents";
import {
  folded,
  waits as head,
  moreAbout,
  openRow,
  pane,
  row,
  rows,
  title,
  worthALook,
} from "./fixtures/inbox";
import type { LevelsDesk } from "./fixtures/levels-desk";
import {
  approval,
  approvalExcept,
  approvalMenu,
  approvalOptions,
  expectNeedYou,
  fold,
  goTo,
  issue,
  issueRow,
  issuesView,
  openPart,
  openProject,
  projectCard,
  projectIssues,
  projectLink,
  settingsButton,
  says as standing,
  strip,
  view,
  work,
} from "./fixtures/nav";

/* How much the owner checks, on screen (B63). A stubbed desktop answers by the rules every write
   follows, on synthetic projects. */
const at = new Date(2026, 11, 22, 12);
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
/** The choice in the project's top line. */
const checks = approval;
const dialog = (page: Page) => page.getByRole("dialog", { name: "Who approves finished work?" });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
/** What each level is called on screen. */
const levelTitles: Record<string, string> = {
  "Hands-on": "You, always",
  Checkpoints: "You, except small things",
  Delegated: "An agent",
};
const radio = (scope: Locator, name: string) =>
  scope.getByRole("radio", { name: levelTitles[name] ?? name, exact: true });
/** The same level in the list of an epic. */
const own = (name: string) => ({ label: levelTitles[name] ?? name });
const area = (scope: Locator, name: string) => scope.getByRole("combobox", { name, exact: true });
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
  await settingsButton(page).click();
  await button(settings(page), "Who approves work").click();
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
  await expect(checks(page)).toHaveText("You, except small things");
  await approvalOptions(page);
  const box = dialog(page);
  await expect(radio(box, "Same as my other projects")).toBeChecked();
  await expect(radio(box, "Same as my other projects")).toBeFocused();
  await expect(radio(box, "Same as my other projects")).toHaveAccessibleDescription(
    "Right now: you, except small things.",
  );
  // The areas are folded until one of them has its own.
  await expect(area(box, "Sound")).toBeHidden();
  await expect(waits(page)).toBeEmpty();
  await radio(box, "Delegated").check();
  await expect(waits(page)).toHaveText(
    "3 issues are waiting for you. An agent can approve them too.",
  );
  await box.getByText("Epics", { exact: true }).click();
  await area(box, "Sound").selectOption(own("Hands-on"));
  await expect(waits(page)).toHaveText(
    "3 issues are waiting for you. Only you can approve them. Agents go on with what they've started, without asking you.",
  );
  await expect(box.locator("summary")).toHaveText("Epics (1 different)");
  await shot(page, "dialog");
  // Nothing is written until Save.
  expect(d.p.revision).toBe(before);
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on", capability: sound },
    { type: "level", level: "delegated" },
  ]);
  await expect(checks(page)).toHaveText("An agent");
  await expect(approvalExcept(page)).toHaveText("except in 1 epic");
  await expect(checks(page)).toBeFocused();
  await shot(page, "project");

  // The panel of an item says what holds there.
  await projectIssues(page);
  await view(page)
    .getByRole("button", { name: /Tune the filter/ })
    .first()
    .click();
  await fold(page, "Assignment");
  const line = issue(page).locator(".owner-check small");
  await expect(line).toHaveText("Only you can finish issues here.");
  // It is ticked once the desktop has answered.
  const mark = issue(page).getByRole("checkbox", { name: "Require my review" });
  await mark.click();
  await expect(mark).toBeChecked();
  await expect(line).toHaveText("No agent can close this without you.");
  expect(d.sent.at(-1)).toEqual({ type: "ownerCheck", id: filter, on: true });

  // Cleared again, history says so in words.
  await openProject(page);
  await approvalOptions(page);
  await expect(area(dialog(page), "Sound")).toHaveValue("hands-on");
  await area(dialog(page), "Sound").selectOption("Same as the project");
  await radio(dialog(page), "Same as my other projects").check();
  await button(dialog(page), "Save").click();
  await expect(checks(page)).toHaveText("You, except small things");
  await projectLink(page, "History");
  const history = view(page).locator(".project-history");
  for (const words of [
    "You decided to approve everything in “Sound”",
    "You let an agent approve finished work",
    "You decided to treat “Sound” like the rest of the project again",
    "You decided to treat this project like your others again",
  ])
    await expect(history.getByText(words, { exact: true })).toHaveCount(1);
  await expect(history).not.toContainText("null");
});

const picks = (page: Page) => approvalMenu(page).getByRole("menuitemradio");
const pickOf = (page: Page, name: string) =>
  picks(page).and(
    page.getByRole("menuitemradio", { name: levelTitles[name] ?? name, exact: true }),
  );
const said = (page: Page) => bar(page).locator(".answer-text");

test("who approves is chosen at the top of every page of a project, and counts at once (PH-117)", async ({
  page,
}) => {
  const d = await desk();
  const { power } = d.levels();
  d.act({ type: "level", level: "checkpoints", capability: power }, -3);
  await open(page, d);
  const card = await projectCard(page, "Synth");
  await button(card, "Synth").click();
  await expect(checks(page)).toHaveAccessibleName("Approval You, except small things");
  await checks(page).click();
  await expect(picks(page)).toHaveText([
    "Same as my other projectsRight now: you, except small things",
    "You, alwaysAgents also ask you before they start",
    "You, except small thingsAn agent approves those",
    "An agentNo agent is connected now, so finished work comes to you",
  ]);
  await expect(picks(page).and(page.getByRole("menuitemradio", { checked: true }))).toHaveText(
    /^Same as my other projects/,
  );
  await expect(pickOf(page, "Hands-on")).toHaveAccessibleDescription(
    "Agents also ask you before they start",
  );
  await shot(page, "menu");
  // Nothing is written by looking, nor by choosing what is chosen.
  await pickOf(page, "Same as my other projects").click();
  await expect(approvalMenu(page)).toBeHidden();
  expect(d.sent).toEqual([]);

  await checks(page).click();
  await pickOf(page, "Hands-on").click();
  await expect(said(page)).toHaveText(
    "You decided to approve everything in “Synth”. 3 issues are waiting for you. Only you can approve them. Agents go on with what they've started, without asking you.",
  );
  await expect(checks(page)).toHaveText("You, always");
  await expect(approvalExcept(page)).toHaveText("except in 1 epic");
  await expect(checks(page)).toHaveAccessibleDescription("except in 1 epic");
  await expect(checks(page)).toBeFocused();
  expect(d.sent).toEqual([{ type: "level", level: "hands-on" }]);

  // It is as good on the project's other pages, and Undo works from there.
  for (const name of ["List", "Board", "Backlog"] as const) {
    await issuesView(page, name);
    await expect(checks(page)).toHaveText("You, always");
  }
  await openProject(page);
  for (const name of ["Docs", "History"] as const) {
    await projectLink(page, name);
    await expect(checks(page)).toHaveText("You, always");
  }
  await button(bar(page), "Undo").click();
  await expect(said(page)).toHaveText("Undone. “Synth” is the same as your other projects again.");
  await expect(checks(page)).toHaveText("You, except small things");
  await expect(approvalExcept(page)).toHaveCount(0);
  expect(d.sent.at(-1)).toEqual({ type: "level", level: null });

  // Where several projects are open, each has its own, so none is there.
  await goTo(page, "Issues");
  await expect(view(page).locator(".issues-head")).toBeVisible();
  await expect(checks(page)).toHaveCount(0);
});

test("the choice at the top of a project works by keyboard (PH-117)", async ({ page }) => {
  const d = await desk();
  d.levels();
  d.connect();
  await open(page, d);
  await openProject(page);
  await checks(page).focus();
  await expect(checks(page)).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowDown");
  await expect(checks(page)).toHaveAttribute("aria-expanded", "true");
  await expect(pickOf(page, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const more = approvalMenu(page).getByRole("menuitem", { name: "More options…" });
  await expect(more).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(pickOf(page, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("End");
  await expect(more).toBeFocused();
  await page.keyboard.press("Home");
  await expect(pickOf(page, "Same as my other projects")).toBeFocused();
  // Escape closes it, and doesn't go back a page.
  await page.keyboard.press("Escape");
  await expect(approvalMenu(page)).toBeHidden();
  await expect(checks(page)).toBeFocused();
  await expect(view(page)).toHaveAccessibleName("Synth");
  // Tab goes on to what is beside it.
  await page.keyboard.press("Space");
  await expect(pickOf(page, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(approvalMenu(page)).toBeHidden();
  await expect(button(view(page), "Edit project")).toBeFocused();
  // Enter chooses, and the focus stays where the owner was.
  await checks(page).focus();
  await page.keyboard.press("Enter");
  await expect(pickOf(page, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await expect(pickOf(page, "Delegated")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(checks(page)).toHaveText("An agent");
  await expect(checks(page)).toBeFocused();
  await expect(said(page)).toHaveText(
    "You let an agent approve finished work in “Synth”. 3 issues are waiting for you. An agent can approve them too.",
  );
  // A click elsewhere closes it too.
  await checks(page).click();
  await page.mouse.click(700, 800);
  await expect(approvalMenu(page)).toBeHidden();
  expect(d.sent).toEqual([{ type: "level", level: "delegated" }]);
});

test("a choice at the top that isn't saved says so, and one from elsewhere stays (PH-117)", async ({
  page,
}) => {
  const d = await desk();
  d.levels();
  await open(page, d);
  await openProject(page);
  const pick = async (name: string) => {
    await checks(page).click();
    await pickOf(page, name).click();
  };
  // Another window was faster, and this page hadn't looked since.
  d.act({ type: "level", level: "delegated" }, 2);
  await pick("Hands-on");
  await expect(said(page)).toHaveText(
    "Something else was chosen for “Synth” meanwhile, so Hub left that.",
  );
  await expect(checks(page)).toHaveText("An agent");
  await expect(button(bar(page), "Try again")).toHaveCount(0);
  // Nothing answers, both times it is asked.
  d.down = 2;
  await pick("Hands-on");
  await expect(said(page)).toHaveText(
    "Hub couldn't confirm who approves finished work in “Synth”.",
  );
  await expect(checks(page)).toHaveText("An agent");
  // While it is saved the new choice shows, and no second one can be made.
  const answer = slowly(d);
  await button(bar(page), "Try again").click();
  await expect(checks(page)).toHaveText("You, always");
  await expect(checks(page)).toHaveAttribute("aria-disabled", "true");
  await checks(page).click({ force: true });
  await expect(approvalMenu(page)).toBeHidden();
  answer();
  await expect(checks(page)).not.toHaveAttribute("aria-disabled");
  await expect(said(page)).toContainText("You decided to approve everything in “Synth”.");
  // Something else is chosen by the time they press Undo.
  await meanwhile(page, () => d.act({ type: "level", level: "checkpoints" }, 5));
  await button(bar(page), "Undo").click();
  await expect(said(page)).toHaveText(
    "Something else was chosen for “Synth” meanwhile, so Hub left that.",
  );
  await expect(checks(page)).toHaveText("You, except small things");
});

for (const [width, height] of [
  [1280, 720],
  [1024, 720],
  [360, 740],
] as const)
  test(`the choice and all of its menu fit at ${width} pixels (PH-117)`, async ({ page }) => {
    const d = await desk();
    const { sound, power } = d.levels();
    for (const capability of [sound, power])
      d.act({ type: "level", level: "hands-on", capability }, -3);
    await open(page, d, width);
    await page.setViewportSize({ width, height });
    const card = await projectCard(page, "Synth");
    await button(card, "Synth").click();
    for (const [name, on] of [
      ["epics", () => issuesView(page, "Epics")],
      ["list", () => issuesView(page, "List")],
      ["details", () => openProject(page)],
    ] as const) {
      await on();
      await expect(approvalExcept(page)).toHaveText("except in 2 epics");
      await fits(page, width);
      await checks(page).click();
      await expect(pickOf(page, "Same as my other projects")).toBeInViewport({ ratio: 1 });
      await expect(approvalMenu(page).getByRole("menuitem")).toBeInViewport({ ratio: 1 });
      await fits(page, width);
      await page.screenshot({ path: `test-results/levels-top-${name}-${width}.png` });
      await page.keyboard.press("Escape");
    }
  });

test("the default reaches projects without their own (B63)", async ({ page }) => {
  const d = await desk();
  d.levels();
  await open(page, d);
  await settingsButton(page).click();
  const box = settings(page);
  await button(box, "Who approves work").click();
  await expect(radio(box, "Checkpoints")).toBeChecked();
  await expect(box.getByRole("listitem").filter({ hasText: "Radio" })).toHaveText(
    "Radio You approve everything",
  );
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
    "Nothing was saved. This changed to “You, always” in another window while you had it open. Save again to change it to “An agent”.",
  );
  expect(d.prefs.review).toEqual({ level: "hands-on" });
  await button(box, "Save settings").click();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "delegated" });
  expect(d.prefs.statuses[0]?.name).toBe("Someday");
  // The one without its own follows, and the other keeps what it has.
  await openProject(page);
  await expect(checks(page)).toHaveText("An agent");
  await approvalOptions(page);
  await expect(radio(dialog(page), "Same as my other projects")).toHaveAccessibleDescription(
    "Right now: an agent.",
  );
  await button(dialog(page), "Cancel").click();
  await openProject(page, "Radio");
  await expect(checks(page)).toHaveText("You, always");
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
  /** From the drop-down to the window behind it. */
  const byKeys = async () => {
    for (const key of ["Enter", "End", "Enter"]) await page.keyboard.press(key);
  };
  await checks(page).focus();
  await byKeys();
  const box = dialog(page);
  await expect(radio(box, "Same as my other projects")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(radio(box, "Hands-on")).toHaveAccessibleDescription(
    "Agents also ask you before they start.",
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
  await expect(checks(page)).toHaveText("You, always");
  await fits(page, 360);
  // With nothing chosen, Escape just closes, and focus goes back.
  await byKeys();
  await expect(radio(box, "Hands-on")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(checks(page)).toBeFocused();
  // Closed and opened again at once, before the browser has told the page that it closed.
  await approvalOptions(page);
  await expect(box).toBeVisible();
  await button(box, "Close").evaluate(async (close: HTMLElement) => {
    const opener = document.querySelector<HTMLElement>(".approval-menu [role=menuitem]");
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
  await byKeys();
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
  await approvalOptions(page);
  const box = dialog(page);
  await radio(box, "Hands-on").check();
  await box.getByText("Epics", { exact: true }).click();
  await area(box, "Sound").selectOption(own("Delegated"));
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
  await expect(box.getByRole("alert")).toContainText(
    `You approve finished work in ${apart("Power")} now.`,
  );
  await expect(button(box, "Save")).toHaveCount(0);
  await expect(button(box, "Keep my choices")).toBeFocused();
  expect(d.sent).toEqual([]);
  await button(box, "Keep my choices").click();
  await expect(area(box, "Power")).toHaveValue("checkpoints");
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on" },
    { type: "level", level: "delegated", capability: sound },
  ]);
  await expect(checks(page)).toHaveText("You, always");
  await expect(approvalExcept(page)).toHaveText("except in 2 epics");

  // Seen only on Save, when the page hadn't looked since: refused, shown, and not overwritten.
  await approvalOptions(page);
  await radio(box, "Checkpoints").check();
  d.act({ type: "level", level: "delegated" }, 3);
  await button(box, "Save").click();
  await expect(box.getByRole("alert")).toContainText(
    "An agent approves finished work in the project now.",
  );
  await expect(radio(box, "Checkpoints")).toBeChecked();
  await expect(button(box, "Keep my choices")).toBeFocused();
  await button(box, "Cancel").click();
  await expect(checks(page)).toHaveText("An agent");
  await expect(approvalExcept(page)).toHaveText("except in 1 epic");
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
  const mine = button(box, "Who approves work, not saved");
  const outs = [
    () => button(box, "Close settings").click(),
    () => page.keyboard.press("Escape"),
    () => button(box, "Agent access").click(),
    () => button(box, "Import projects…").click(),
    () => button(box, "Scan now").click(),
  ];
  for (const out of outs) {
    await button(box, "Watched folders").click();
    await expect(button(box, "Scan now")).toBeVisible();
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
  await button(box, "Scan now").click();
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
  await projectIssues(page);
  await view(page)
    .getByRole("button", { name: /Tune the filter/ })
    .first()
    .click();
  await fold(page, "Assignment");
  await expect(issue(page).locator(".owner-check small")).toHaveText(
    "Only you can finish issues here.",
  );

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
    "Your settings were changed in another window, so yours weren't saved. Press Cancel, then open Settings again to see how they are now.",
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
  await expect(box.getByRole("alert")).toContainText(
    "This changed to “You, always” in another window",
  );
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
  await approvalOptions(page);
  const box = dialog(page);
  const body = box.locator(".levels-body");
  await radio(box, "Hands-on").check();
  await box.getByText("Epics", { exact: true }).click();
  await area(box, "Sound").selectOption(own("Delegated"));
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
  // What was saved is no change of someone else's, and only the rest goes again.
  await expect(button(box, "Keep my choices")).toHaveCount(0);
  await expect(area(box, "Sound")).toHaveValue("delegated");
  await button(box, "Save").click();
  await expect(box).toHaveCount(0);
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on" },
    { type: "level", level: "delegated", capability: sound },
  ]);

  // Another window sets a level between two writes: what was saved is said with what changed.
  await approvalOptions(page);
  await radio(box, "Checkpoints").check();
  await area(box, "Sound").selectOption(own("Hands-on"));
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
    "This changed while you had it open. An agent approves finished work in the project now. The rest of what you chose isn't saved yet.",
  ]);
  await expect(button(box, "Keep my choices")).toBeFocused();
  await button(box, "Keep my choices").click();
  await expect(box.getByRole("alert")).toHaveCount(0);
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("You, except small things");
  await expect(approvalExcept(page)).toHaveText("except in 1 epic");
});

test("an area that goes while the dialog is open is named, and focus stays in the dialog (B63)", async ({
  page,
}) => {
  const d = await desk();
  const { power } = d.levels();
  await open(page, d);
  await openProject(page);
  await approvalOptions(page);
  const box = dialog(page);
  await box.getByText("Epics", { exact: true }).click();
  await area(box, "Power").selectOption(own("Hands-on"));
  await meanwhile(page, () => d.act({ type: "dismiss", id: power }, 2));
  await expect(area(box, "Power")).toHaveCount(0);
  await expect(box.getByRole("alert")).toHaveText(
    `${apart("Power")} is no longer an epic of this project, so it can't have its own choice.`,
  );
  // The notice of a change elsewhere takes the place of Save, and goes once that is what they chose.
  await radio(box, "Hands-on").check();
  await button(box, "Save").focus();
  await meanwhile(page, () => d.act({ type: "level", level: "delegated" }, 3));
  await expect(button(box, "Keep my choices")).toBeFocused();
  await meanwhile(page, () => d.act({ type: "level", level: "hands-on" }, 4));
  await expect(button(box, "Keep my choices")).toHaveCount(0);
  await expect(radio(box, "Hands-on")).toBeChecked();
  await expect(radio(box, "Hands-on")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(checks(page)).toBeFocused();
  expect(d.sent).toEqual([]);
});

test("the demo sets who approves finished work, for a project and by default (B63)", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Macro Pad");
  await expect(checks(page)).toHaveText("You, except small things");
  await approvalOptions(page);
  const box = page.getByRole("dialog", { name: "Who approves finished work?" });
  await radio(box, "Hands-on").check();
  await expect(box.locator(".levels-foot [role=status]")).toContainText("waiting for you");
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("You, always");
  await settingsButton(page).click();
  await button(settings(page), "Who approves work").click();
  await expect(settings(page).getByRole("listitem")).toHaveText("Macro Pad You approve everything");
  await radio(settings(page), "Delegated").check();
  await button(settings(page), "Save settings").click();
  await expect(settings(page)).toHaveCount(0);
  // Both are still there after a reload.
  await page.reload();
  await openProject(page, "Macro Pad");
  await expect(checks(page)).toHaveText("You, always");
  await approvalOptions(page);
  await expect(radio(box, "Same as my other projects")).toHaveAccessibleDescription(
    "Right now: an agent.",
  );
});

/* Spot checks: closes in a Delegated project that Hub picked for the owner to look at. */

async function openClosed(page: Page, name: RegExp) {
  await button(await unchecked(page), name).click();
}
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox", exact: true });
/** What asks for nothing, folded under all that waits. */
const looks = (page: Page) => view(page).locator(".ip-rows > details");
/** Opens a row of those. */
async function lookAt(page: Page, text: string | RegExp) {
  await worthALook(page);
  await openRow(page, text);
}
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const amber = (scope: Locator) => scope.locator("[data-tone=wait]");
const says = "Coordinator closed this already, and you can look but don't have to.";
const sent = {
  changed: "The trimmer sits on the board.",
  test: "Turn it on cold and count to 120.",
  expected: "The tuner stops moving.",
  build: "dist/synth-0.4.uf2",
};

/** The requests on a piece of work, in its panel. */
async function onItem(page: Page, name: string) {
  await openProject(page);
  await projectIssues(page, true);
  await button(issueRow(page, name), /./).click();
  // The record is in Details, and what there is to answer is on the issue itself (B181).
  await fold(page, "Questions and reviews");
  await work(issue(page));
  return issue(page);
}

test("a spot check is passed from Agents (B63, B131)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  d.closed("Label the jack", -60, {}, [], false);
  d.closed("Tune the filter", -90);
  await open(page, d);
  // It asks for nothing, so it is counted nowhere.
  await expectNeedYou(page, 0);
  const closed = await unchecked(page);
  await expect(closed.locator("summary")).toHaveText(
    "Closed without your review (3, 2 worth a look)",
  );
  const row = closed.getByRole("listitem");
  await expect(row).toHaveCount(3);
  const picked = "Today, Synth, worth a look. Closed by Coordinator, not reviewed by you";
  await expect(row.nth(0)).toContainText("Tune the filter");
  await expect(row.nth(0)).toContainText(picked);
  await expect(row.nth(1)).toContainText("Trim the oscillator");
  await expect(row.nth(1)).toContainText(picked);
  // The last to land comes after them, since nobody picked it.
  await expect(row.nth(2)).toContainText("Closed by Coordinator, not reviewed by you");
  await expect(row.nth(2)).not.toContainText("Picked");
  await expect(amber(closed)).toHaveCount(0);
  await shot(page, "spot-closed");

  await button(closed, /Trim the oscillator$/).click();
  await expect(looks(page)).toHaveAttribute("open", "");
  await expect(head(page)).toHaveText("Empty");
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toHaveAttribute("aria-current", "true");
  await expect(rows(page).first()).toBeFocused();
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page)).toContainText(says);
  await expect(pane(page)).toContainText("Coordinator's notePlayed it for an hour, and it holds.");
  await expect(pane(page)).toContainText("The trimmer sits on the board.");
  await expect(pane(page)).toContainText("dist/synth-0.4.uf2");
  await expect(amber(inbox(page))).toHaveCount(0);
  await shot(page, "spot-pane");

  // Five seconds to take it back, as with any answer.
  await button(pane(page), "Looks good").click();
  await expect(bar(page)).toContainText("You said SY-1 looks good. Hub saves this in 5 seconds.");
  await button(bar(page), "Undo").click();
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(button(pane(page), "Looks good")).toBeVisible();
  expect(d.sent).toEqual([]);
  await button(pane(page), "Looks good").click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You said SY-1 looks good. It stays closed.");
  expect(d.sent).toEqual([{ type: "close", id: trim.id, request: trim.spot }]);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  // What they checked is no more among what they didn't.
  await unchecked(page);
  await expect(closed.locator("summary")).toHaveText(
    "Closed without your review (2, 1 worth a look)",
  );
  await expect(row.filter({ hasText: "Trim the oscillator" })).toHaveCount(0);
});

test("a spot check is failed with a bug, and none is lost when an agent is faster (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  const filter = d.closed("Tune the filter", -90);
  await open(page, d);
  await openClosed(page, /Trim the oscillator$/);
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press("d");
  const wrong = pane(page).getByLabel("What went wrong");
  await expect(wrong).toBeFocused();
  await wrong.fill("It drifts when warm");
  await expect(pane(page)).toContainText("SY-1 goes back to Builder, and Hub adds a bug for it.");
  // The answer never gets there. The bar leads back to the check, with the words still in it.
  d.down = 1;
  await button(pane(page), "Send back").click();
  await expect(bar(page)).toContainText("You sent SY-1 back. Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText(
    "Hub couldn't confirm that your answer was saved. It's still here, so try again.",
  );
  await goTo(page, "Issues");
  await button(bar(page), "Open").click();
  await expect(looks(page)).toHaveAttribute("open", "");
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page)).toContainText(says);
  await expect(wrong).toHaveValue("It drifts when warm");
  await button(bar(page), "Try again").click();
  await expect(bar(page)).toContainText(
    "You sent SY-1 back. It's back with Builder, with bug SY-3.",
  );
  expect(d.sent).toMatchObject([
    { type: "return", id: trim.id, request: trim.spot, note: "It drifts when warm" },
  ]);

  // The next one is taken back in hand while the owner writes: what they had stays, and says why.
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await button(pane(page), "Send back to fix…").click();
  await wrong.fill("It clicks");
  await meanwhile(page, () => d.reopen(filter.id, "Third"));
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await expect(pane(page)).toContainText("Third reopened SY-2.");
  await expect(wrong).toHaveValue("It clicks");
  await expect(wrong).toBeFocused();
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await expect(rows(page)).toHaveCount(0);
  // Closed again it is picked for certain, and has their words.
  await meanwhile(page, () => {
    d.act({ type: "review", id: filter.id, note: "Ready", release: true }, 3, "Third");
    d.act({ type: "close", id: filter.id, note: "No clicks" }, 4, "Coordinator");
  });
  await expect(pane(page)).toContainText("Coordinator closed SY-2 again. Your note is kept.");
  await button(pane(page), "Show it").click();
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
  await expectNeedYou(page, 1);
  await openClosed(page, /Trim the oscillator$/);
  await expect(pane(page)).toContainText("Part of SY-R1, 2 of 2 issues built.");
  await button(pane(page), "Review all").click();
  await expect(row(page, "Stay in tune")).toHaveAttribute("aria-current", "true");
  await expect(head(page)).toHaveText("1 waiting for you");
  await expect(title(page)).toHaveText("Stay in tune");
  await expect(pane(page)).toContainText("Closed by Coordinator, not reviewed by you");
  // Failed, it is work to come again, and the whole says so before it could be passed.
  await lookAt(page, "Trim the oscillator");
  await button(pane(page), "Send back to fix…").click();
  await pane(page).getByLabel("What went wrong").fill("It drifts");
  await button(pane(page), "Send back").click();
  await openRow(page, "Stay in tune");
  await expect(title(page)).toHaveText("Stay in tune");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText(
    "You sent SY-2 back. It's back with Builder, with bug SY-3.",
  );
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
  await expect(looks(page)).toHaveCount(0);
  await overview(page);
  await expect(lineOf(page, "Closed without your review")).toHaveCount(0);
  await goTo(page, "Inbox");
  const item = await onItem(page, "Trim the oscillator");
  await expect(standing(item)).toHaveText(says);
  await expect(item).toContainText("Closed by Coordinator, 14 days ago");
  await expect(amber(item)).toHaveCount(0);
  await shot(page, "spot-item");
  // All of it is still there to read, on the issue itself, and nothing leads to a row for it.
  await expect(item).toContainText("Turn it on cold and count to 120.");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(looks(page)).toHaveCount(0);
  await onItem(page, "Trim the oscillator");
  await button(item, "Looks good").click();
  await expect(bar(page)).toContainText("You said SY-1 looks good.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You said SY-1 looks good. It stays closed.");
  await expect(item).toContainText("you approved it");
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
  await lookAt(page, "Trim the oscillator");
  await expect(rows(page)).toHaveCount(2);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await page.clock.runFor(90_000);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(rows(page)).toHaveCount(2);
  // Answered, it is one less, and the next comes up.
  await button(pane(page), "Looks good").click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You said SY-1 looks good. It stays closed.");
  await expect(title(page)).toHaveText(/Tune the filter$/);
  expect(d.sent).toEqual([{ type: "close", id: trim.id, request: trim.spot }]);
  // The last one stays as well, for as long as they are here.
  await page.clock.fastForward(45 * 60_000);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(looks(page)).toHaveCount(0);
});

test("a spot check that ended first shows all the owner wrote, wherever they come from (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  const trim = d.closed("Trim the oscillator", -120, sent);
  await open(page, d);
  await openClosed(page, /Trim the oscillator$/);
  await button(pane(page), "Send back to fix…").click();
  await pane(page).getByLabel("What went wrong").fill("It drifts when warm");
  await pane(page).getByLabel("Title of the bug").fill("Drift");
  await button(pane(page), "Send back").click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  d.reopen(trim.id, "Third");
  await goTo(page, "Issues");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Third reopened SY-1 first");
  await button(bar(page), "Open").click();
  // It has no row any more, so the focus is on what is said of it.
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await expect(pane(page)).toContainText("Third reopened SY-1.");
  await expect(pane(page)).toContainText("It drifts when warm");
  await expect(pane(page)).toContainText("Bug title: Drift");
  // Closed again and failed for good, the line about the first answer has had its time.
  await meanwhile(page, () => {
    d.act({ type: "review", id: trim.id, note: "Ready", release: true }, 3, "Third");
    d.act({ type: "close", id: trim.id, note: "It holds" }, 4, "Coordinator");
  });
  await button(pane(page), "Open the new review").click();
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("It drifts when warm");
  await button(pane(page), "Send back").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You sent SY-1 back. It's back with Third, with bug SY-2.");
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
  const closed = await unchecked(page);
  await expect(closed.locator("summary")).toContainText("1 worth a look");
  await button(closed, /Trim the oscillator$/).click();
  await button(pane(page), "Review all").click();
  await expect(title(page)).toHaveText("Stay in tune");
  await button(pane(page), "Approve and close").click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You reviewed SY-R1, and it's met. SY-1 is closed.");
  await expect(looks(page)).toHaveCount(0);
  await overview(page);
  await expect(closed).toHaveCount(0);
  await shot(page, "spot-since");
  // On the work itself they can say something of it still.
  await button(agentsPart(page, "Finished today"), /Trim the oscillator$/).click();
  const item = issue(page);
  await expect(standing(item)).toHaveText(says);
  await button(item, "Looks good").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You said SY-2 looks good. It stays closed.");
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
  const item = await onItem(page, "Trim the oscillator");
  // It asks for nothing, so no button stands out.
  await expect(button(item, "Looks good")).toHaveClass("soft");
  await expect(button(item, "Review all")).toHaveClass("text-link");
});

test("the pictures of a spot check say what became of them (B63)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  const picture = { folder: "SY", name: "SY-1-after.png", digest: "1".padStart(64, "0") };
  d.closed("Trim the oscillator", -120, sent, [], true, [{ ...picture, side: "after" }]);
  await open(page, d);
  await openClosed(page, /Trim the oscillator$/);
  // Its work is closed, so nobody is asked to send it again.
  const pictures = pane(page).getByRole("region", { name: "Pictures from Builder" });
  await expect(pictures).toContainText("This picture is gone.");
  await expect(pictures).not.toContainText("again");
  await expect(folded(page)).toContainText(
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
  const item = await onItem(page, "Trim the oscillator");
  const pictures = item.getByRole("region", { name: "Pictures from Builder" });
  await expect(pictures).toContainText(
    "This picture is gone. Hub keeps these pictures until 21 days after the work was closed.",
  );
  await expect(item).not.toContainText("Hub deletes these");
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
  await button(await unchecked(page), /Trim the oscillator$/).focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText(says);
  await expect(pane(page)).toContainText("What Builder says of SY-R1");
  await expect(pane(page)).toContainText("Builder says it's met");
  await expect(pane(page)).toContainText("Part of SY-R1, 1 of 2 issues built.");
  await fits(page, 360, pane(page));
  await shot(page, "spot-360");
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText(/Tune the filter$/);
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  await page.keyboard.press("a");
  await expect(button(pane(page), "Looks good")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText("You said SY-2 looks good. Hub saves this in 5 seconds.");
  await fits(page, 360, pane(page));
  await page.clock.runFor(5200);
  await expect(title(page)).toHaveText(/Tune the filter$/);
  // After the last one the list has nothing left to look at.
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("d");
  await page.keyboard.type("It clicks");
  await button(pane(page), "Send back").press("Enter");
  await expect(bar(page)).toContainText("You sent SY-3 back.");
  await page.clock.runFor(5200);
  await expect(inbox(page)).toContainText("You've answered everything");
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await expect(looks(page)).toHaveCount(0);
});

/* Plans: before an agent starts on work in Hands-on, the owner says go ahead (B63). */

const brief = "Swap the 741 for a TL072 and trim the oscillator again.";
const how = [
  "1. Take out the 741 and fit a TL072 in the same socket.",
  "2. Trim the oscillator from cold.",
  "",
  "You'll hear less hiss, and it holds its pitch after two minutes.",
].join("\n");
const next = (key: string) =>
  `If you approve, Builder can start on ${key}. You review the result before it's done.`;
/** A part of the pane, by how it starts. */
const part = (page: Page, starts: RegExp) =>
  pane(page).locator(".req-section").filter({ hasText: starts });
const plan = (page: Page) => pane(page).getByRole("region", { name: "The plan", exact: true });
const note = (page: Page) => pane(page).getByLabel("What should be different?");

test("the owner reads a plan and says go ahead (B63)", async ({ page }) => {
  const d = await desk();
  d.handsOn();
  const sound = d.issue("Sound", { kind: "Epic" });
  const need = d.need("Stay in tune");
  const about = { parent: sound, description: "It drifts by a cent when it warms up." };
  const trim = d.piece("Trim the oscillator", [need], about);
  d.issue("Cut the trimmer's hole", { kind: "Subtask", parent: trim });
  const picture = { folder: "SY", name: "SY-2-before.png", digest: "1".padStart(64, "0") };
  const request = d.plan(trim, brief, how, -20, [{ ...picture, side: "before" }]);
  await open(page, d);
  await expectNeedYou(page, 1);
  await expect(rows(page)).toHaveText([/^Review.*Plan: Trim the oscillator.*Synth/s]);
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(pane(page).locator(".sheet-head .key")).toHaveText("SY-2");
  await expect(standing(pane(page))).toHaveText(
    "Builder sent you a plan, and work starts once you approve it.",
  );
  await expect(pane(page)).toContainText(brief);
  await expect(plan(page)).toContainText("Take out the 741");
  await expect(plan(page)).toContainText("after two minutes.");
  await expect(pane(page)).toContainText("Approving it also lets Builder start on SY-3.");
  await expect(pane(page).getByRole("region", { name: "Pictures from Builder" })).toBeVisible();
  const go = button(pane(page), "Approve and start");
  await expect(go).toBeInViewport();
  await expect(go).toHaveAccessibleDescription(
    `${next("SY-2")} Approving it also lets Builder start on SY-3.`,
  );
  await shot(page, "plan-pane");
  // What they know already is in the fold.
  const written = part(page, /^SY-2, as you wrote it/);
  await expect(written).toBeHidden();
  const more = await moreAbout(page);
  await expect(written).toContainText("It drifts by a cent when it warms up.");
  await expect(written).toBeVisible();
  await expect(more).toContainText("Parent: SY-1 “Sound”");
  await expect(more).toContainText("Needed for SY-R1 “Stay in tune”");
  await expect(more).toContainText("Under it: SY-3 “Cut the trimmer's hole”.");

  // Five seconds to take it back, as with any answer.
  await go.click();
  await expect(bar(page)).toContainText(
    "You approved the plan for SY-2. Hub saves this in 5 seconds.",
  );
  await button(bar(page), "Undo").click();
  await expect(go).toBeVisible();
  expect(d.sent).toEqual([]);
  await go.click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Builder can start on SY-2.");
  // No document comes of it, so there is none to open.
  await expect(button(bar(page), "Open the document")).toHaveCount(0);
  expect(d.sent).toEqual([{ type: "answer", id: trim, request, outcome: "answered", choice: 0 }]);
  await expect(rows(page)).toHaveCount(0);

  // The work says so, with the plan to read again, and so does the history.
  const item = await onItem(page, "SY-2");
  await expect(await fold(page, "Questions and reviews")).toContainText(
    "You approved the plan, so agents don't have to ask again.",
  );
  await expect(item).toContainText("Plan");
  await expect(item).toContainText("you approved this plan");
  await expect(item.getByText(/Take out the 741/)).toBeHidden();
  await item.getByText("The plan", { exact: true }).click();
  await expect(item.getByText(/Take out the 741/)).toBeVisible();
  await expect(amber(item)).toHaveCount(0);
  await shot(page, "plan-item");
  await openProject(page);
  await projectLink(page, "History");
  await expect(view(page).locator(".project-history")).toContainText(
    "You approved the plan for “Trim the oscillator”",
  );
});

test("a plan waits for what the owner is asked, in it or beside it (B144)", async ({ page }) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  const request = d.plan(trim, "Swap the 741. Should the socket stay?", how);
  const decide = {
    question: "Which colour is the knob?",
    options: [{ title: "Red" }, { title: "Blue" }],
    fallback: "Red",
  };
  const colour = d.act({ type: "ask", id: trim, kind: "decide", decide }, -10, "Builder");
  await open(page, d);
  await openRow(page, /Plan: Trim the oscillator/);
  const go = button(pane(page), "Approve and start");
  const beside = pane(page).getByRole("region", { name: "Builder asked you something about this" });
  await expect(beside).toContainText("Which colour is the knob?");
  const inside = pane(page).getByRole("region", { name: "Builder asks you something here" });
  await expect(inside.locator("blockquote")).toHaveText(["Should the socket stay?"]);
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await expect(go).toHaveAccessibleDescription(/Answer that first, and then you can approve it\./);
  await shot(page, "plan-asks");
  // Turning it down needs none of that.
  await expect(button(pane(page), "Send back…")).toBeEnabled();
  await button(beside, "Answer it").click();
  await expect(
    pane(page).getByRole("heading", { name: "Which colour is the knob?" }),
  ).toBeVisible();
  await pane(page).getByRole("radio", { name: "Blue" }).check();
  await button(pane(page), "Answer").click();
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(beside).toHaveCount(0);
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await inside.getByRole("textbox", { name: "Your answer (required)" }).fill("Yes, keep it");
  await expect(go).toHaveAttribute("aria-disabled", "false");
  await go.click();
  await page.clock.runFor(5200);
  await expect.poll(() => d.sent.length).toBe(2);
  expect(d.sent).toMatchObject([
    { type: "answer", id: trim, request: colour, outcome: "answered", choice: 1 },
    { type: "answer", id: trim, request, outcome: "answered", choice: 0, note: "Yes, keep it" },
  ]);
});

test("a whole requirement and the issue itself wait for an answer too (B144)", async ({ page }) => {
  const d = await desk();
  const need = d.need("Stay in tune", { criteria: [{ text: "From cold" }] });
  const trim = d.piece("Trim the oscillator", [need]);
  const changed = "The trimmer sits on the board. Does the hum bother you?";
  d.send(trim, "Builder", -30, { ...sent, changed });
  const jack = d.issue("Label the jack");
  d.send(jack, "Builder", -20, { ...sent, changed: "It says Out. Or do you want Line?" });
  await open(page, d);
  await openRow(page, "Stay in tune");
  const asks = (scope: Locator) =>
    scope.getByRole("region", { name: "Builder asks you something here" });
  const answer = (scope: Locator) =>
    asks(scope).getByRole("textbox", { name: "Your answer (required)" });
  const yes = button(pane(page), "Approve and close");
  await expect(asks(pane(page)).locator("blockquote")).toHaveText(["Does the hum bother you?"]);
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await yes.click({ force: true });
  await expect(answer(pane(page))).toBeFocused();
  await shot(page, "whole-asks");
  await answer(pane(page)).fill("Not at all");
  await yes.click();
  await page.clock.runFor(5200);
  await expect.poll(() => d.sent.length).toBe(1);
  expect(d.sent[0]).toMatchObject({ type: "verify", note: "Not at all" });

  // On the issue it is the same.
  const item = await onItem(page, "Label the jack");
  await expect(asks(item).locator("blockquote")).toHaveText(["Or do you want Line?"]);
  await expect(button(item, "Approve and close")).toHaveAttribute("aria-disabled", "true");
  await shot(page, "item-asks");
  await asks(item).getByRole("checkbox", { name: "This needs no answer" }).check();
  await button(item, "Approve and close").click();
  await page.clock.runFor(5200);
  await expect.poll(() => d.sent.length).toBe(2);
  expect(d.sent[1]).toMatchObject({ type: "close", id: jack });
  expect(d.sent[1]).not.toHaveProperty("note");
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
  await row(page, "Plan:").focus();
  await page.keyboard.press("Enter");
  // All of it is there, and the answer is in reach from the first line to the last.
  await expect(plan(page)).toContainText("60. Measure");
  await expect(button(pane(page), "Show all")).toHaveCount(0);
  const [go, no] = [button(pane(page), "Approve and start"), button(pane(page), "Send back…")];
  await expect(title(page)).toBeFocused();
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
  const send = button(pane(page), "Send back");
  await expect(send).toBeInViewport();
  await expect(send).toBeDisabled();
  await expect(pane(page)).toContainText(
    "No agent starts on SY-1 until you've approved a new plan.",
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
  await expect(bar(page)).toContainText(
    "You sent back the plan for SY-1. Hub saves this in 5 seconds.",
  );
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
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
  await openRow(page, "Plan:");
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(pane(page)).toContainText("You sent back the last plan and wrote:");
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
  await button(pane(page), "Send back…").click();
  await note(page).fill("Keep the 741.");
  // Changed while they write: what they had stays, and says why there is nothing to answer.
  await meanwhile(page, () => d.reword(trim, "Trim the oscillator and the filter"));
  await expect(title(page)).toHaveText("Trim the oscillator and the filter");
  await expect(note(page)).toBeFocused();
  await expect(pane(page)).toContainText(
    "Coordinator changed SY-1 after this plan was sent, so it no longer counts.",
  );
  await expect(note(page)).toHaveValue("Keep the 741.");
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await meanwhile(page, () => d.plan(trim, "Trim both by hand.", how, 2));
  await expect(pane(page)).toContainText("Builder sent a newer plan. Your note is kept.");
  await expect(pane(page)).not.toContainText("Trim both by hand.");
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("New from Builder, just now");
  await expect(pane(page)).toContainText("Trim both by hand.");
  await expect(pane(page)).toContainText(
    "Coordinator changed SY-1 after the last plan, so here's a new one.",
  );
  await expect(note(page)).toHaveValue("Keep the 741.");
  await expect(note(page)).toHaveAccessibleDescription("You wrote this about the last plan.");
  await note(page).fill("Keep the 741, and only by hand.");
  await expect(pane(page)).not.toContainText("You wrote this about the last plan.");
  await button(pane(page), "Cancel").click();

  // Changed in the five seconds after Approve the plan: nothing is saved, and the bar leads to the new plan.
  await button(pane(page), "Approve and start").click();
  await expect(bar(page)).toContainText(
    "You approved the plan for SY-1. Hub saves this in 5 seconds.",
  );
  d.reword(trim, "Trim everything", 3);
  d.plan(trim, "Trim all of it.", how, 4);
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText(
    "Coordinator changed SY-1 after this plan was sent, so your answer wasn't saved.",
  );
  await button(bar(page), "Open the new plan").click();
  await expect(pane(page)).toContainText("Trim all of it.");
  await button(pane(page), "Approve and start").click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("Builder can start on SY-1.");
  await expect(bar(page)).not.toContainText("wasn't saved");

  // The very same plan for work that says something else by now is not the same thing to approve.
  await meanwhile(page, () => {
    d.reword(trim, "Take the oscillator out", 5);
    d.plan(trim, "Trim all of it.", how, 6);
  });
  await openRow(page, "Plan:");
  await expect(title(page)).toHaveText("Take the oscillator out");
  await expect(pane(page)).toContainText("The plan reads the same as last time");
  await expect(pane(page).getByRole("listitem").first()).toHaveText(
    "The text of SY-1 has changed since your last answer.",
  );
  await shot(page, "plan-again");
});

test("what the owner reads can't be swapped, though they touched nothing (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  d.plan(trim, brief, how);
  await open(page, d);
  await expect(title(page)).toHaveText("Trim the oscillator");
  // The same plan but for one line, for work the agent has given another title.
  await meanwhile(page, () => {
    d.reword(trim, "Trim the oscillator.", 1, "Builder");
    d.plan(trim, brief, `${how}\n3. Replace the power board as well.`, 1);
  });
  await expect(pane(page)).toContainText("Builder sent a newer plan. Show it");
  await expect(title(page)).toHaveText("Trim the oscillator.");
  await expect(plan(page)).not.toContainText("Replace the power board");
  // The button is where it was, and answers nothing.
  await expect(button(pane(page), "Approve and start")).toBeDisabled();
  await button(pane(page), "Approve and start").click({ force: true });
  await expect(bar(page)).toHaveCount(0);
  await button(pane(page), "Show it").click();
  await expect(plan(page)).toContainText("Replace the power board");
  await expect(pane(page)).toContainText("New from Builder, just now");
  await expect(button(pane(page), "Approve and start")).toBeEnabled();
});

test("a check that is sent again doesn't replace the one that shows (B63)", async ({ page }) => {
  const d = await desk();
  const trim = d.issue("Trim the oscillator");
  d.send(trim, "Builder", -20, sent);
  await open(page, d);
  await expect(title(page)).toHaveText(/Trim the oscillator$/);
  // Builder takes it up again and sends something else.
  const changed = "It has another power board.";
  await meanwhile(page, () => d.send(trim, "Builder", 2, { ...sent, changed }));
  await expect(pane(page)).toContainText("Builder sent a newer version. Show it");
  await expect(pane(page)).not.toContainText("another power board");
  await expect(button(pane(page), "Approve and close")).toBeDisabled();
  await button(pane(page), "Approve and close").click({ force: true });
  await expect(bar(page)).toHaveCount(0);
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("another power board");
  await expect(pane(page)).toContainText("New from Builder, just now");
  await expect(button(pane(page), "Approve and close")).toBeEnabled();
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
    await openRow(page, "Plan:");
    // The second press lands on whatever the first one brought there: often Cancel, which stays put.
    await button(pane(page), "Send back…").dblclick();
    await expect(note(page)).toBeFocused();
    await page.keyboard.type("Keep the 741.");
    await expect(note(page)).toHaveValue("Keep the 741.");
    // The other way round it closes the form and opens nothing.
    await button(pane(page), "Cancel").dblclick();
    await expect(note(page)).toHaveCount(0);
    await expect(button(pane(page), "Approve and start")).toBeVisible();
    if (width === 360) await button(pane(page), "Back to list").click();
    await openRow(page, "Tune the filter");
    await expect(title(page)).toHaveText(/Tune the filter$/);
    await button(pane(page), "Send back to fix…").dblclick();
    const wrong = pane(page).getByLabel("What went wrong");
    await expect(wrong).toBeFocused();
    await page.keyboard.type("It clicks.");
    await expect(wrong).toHaveValue("It clicks.");
    await button(pane(page), "Cancel").dblclick();
    await expect(wrong).toHaveCount(0);
    await expect(button(pane(page), "Approve and close")).toBeVisible();
    expect(d.sent).toEqual([]);
  });

test("the answer stays in reach wherever the owner is in a long plan (B63)", async ({ page }) => {
  const d = await desk();
  d.handsOn();
  const steps = Array.from({ length: 80 }, (_, i) => `${i + 1}. Measure the pitch again.`);
  d.plan(d.issue("Trim the oscillator"), brief, steps.join("\n"));
  await open(page, d);
  // The plan scrolls by itself, below the strip with the answer (B181).
  const text = plan(page).getByText("80. Measure the pitch again.");
  const go = button(pane(page), "Approve and start");
  await expect(go).toBeInViewport({ ratio: 1 });
  /** How far the last line of the plan is below what shows of the work. The plan is one text. */
  const below = async () => {
    const end = await text.evaluate((e) => e.getBoundingClientRect().bottom);
    const box = await pane(page).locator(".sheet-work").boundingBox();
    return end - ((box?.y ?? 0) + (box?.height ?? 0));
  };
  expect(await below()).toBeGreaterThan(1);
  await shot(page, "plan-more");
  await text.evaluate((e) => e.scrollIntoView({ block: "end" }));
  expect(await below()).toBeLessThanOrEqual(1);
  await expect(go).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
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
  await expect(title(page)).toHaveText("Fit the jack and drop the filter");
  await moreAbout(page);
  const work = part(page, /^SY-1, as Builder changed it/);
  await expect(work).toContainText("SY-1 has only a title, no description.");
});

test("a note on a plan that was answered in another window stands where it was (B63)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const trim = d.issue("Trim the oscillator");
  const request = d.plan(trim, brief, how);
  await open(page, d);
  await button(pane(page), "Send back…").click();
  await note(page).fill("Keep the 741.");
  const no = { outcome: "answered" as const, choice: 1, note: "Not now." };
  await meanwhile(page, () => {
    d.act({ type: "answer", id: trim, request, ...no }, 1);
    d.plan(trim, "Trim it by hand.", how, 2);
  });
  await expect(pane(page)).toContainText("You sent this plan back.");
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
  await onItem(page, "SY-2");
  await work(issue(page));
  await expect(standing(issue(page))).toHaveText(
    "This starts once you've answered the plan for SY-1.",
  );
  await button(standing(issue(page)), "SY-1").click();
  await expect(issue(page).getByRole("heading").first()).toHaveText("Trim the oscillator");
  await expect(issue(page)).toContainText(next("SY-1"));
  await goTo(page, "Inbox");
  await openRow(page, "Plan:");
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(pane(page)).toContainText(next("SY-1"));
  await meanwhile(page, () => d.act({ type: "level", level: "checkpoints" }, 1));
  await expect(pane(page)).toContainText(
    "You review less here now, so an agent may start without your answer.",
  );
  await expect(pane(page)).not.toContainText(next("SY-1"));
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
  await approvalOptions(page);
  const box = dialog(page);
  await expect(radio(box, "Hands-on")).toHaveAccessibleDescription(
    "Agents also ask you before they start.",
  );
  await expect(waits(page)).toBeEmpty();
  await radio(box, "Delegated").check();
  await expect(waits(page)).toHaveText(
    "1 plan is waiting for you. An agent can start without your answer now.",
  );
});

/* Coordinators: in Delegated they check finished work first, and the owner may at any time (B63). */

const empty = "You've answered everything";
const accept = (page: Page) => button(pane(page), "Approve and close");
const sendBack = (page: Page) => button(pane(page), "Send back to fix…");
const change = (page: Page) => pane(page).getByLabel("What has to change");
/** With a coordinator there, and while Hub hasn't heard whether one is. */
const theirs = "A coordinator reviews what Builder finished, and you have nothing to do.";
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
  await expectNeedYou(page, 0);
  await expect(head(page)).toHaveText("Empty");
  await expect(inbox(page)).toContainText(empty);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toBeHidden();
  await lookAt(page, "Trim the oscillator");
  await expect(rows(page)).toContainText("Waiting for a coordinator");
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(standing(pane(page))).toHaveText(theirs);
  await expect(button(strip(pane(page)), "Review it myself")).toBeVisible();
  await expect(pane(page)).toContainText("What changedThe trimmer sits on the board.");
  await expect(amber(inbox(page))).toHaveCount(0);
  await shot(page, "coordinator-pane");

  // On the project's card nothing asks for them either.
  const card = await projectCard(page, "Synth");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: /waiting for you/ })).toHaveCount(0);
  await expect(amber(view(page))).toHaveCount(0);

  // The coordinator did part of it with a helper, and says so. The owner reads it as its word.
  await meanwhile(page, () => {
    const [id = "", request = ""] = [ids[0], sentIn[0]];
    d.act({ type: "return", id, request, note: "It hums" }, -30, "Coordinator");
    const own = d.send(id, "Coordinator", -20, sent);
    const close = { type: "close", id, request: own, note: "Tried it", doneBy: "code-review" };
    d.act(close as Parameters<typeof d.act>[0], -10, "Coordinator");
  });
  await expect((await unchecked(page)).getByRole("listitem")).toContainText(
    "Closed by Coordinator, not reviewed by you. Coordinator says “code-review” did the work",
  );
});

test("after a day the Inbox says so, quietly (B63)", async ({ page }) => {
  const { d } = await leftToAgents(["Trim the oscillator", "Tune the filter"]);
  await open(page, d, 1280, 2);
  // It is no need of the owner's: under the list and folded, in no count, and never amber.
  await expectNeedYou(page, 0);
  await expect(inbox(page)).toContainText(empty);
  await expect(looks(page)).toContainText("Worth a look (2)");
  await expect(rows(page).first()).toBeHidden();
  await lookAt(page, "Trim the oscillator");
  await expect(rows(page)).toHaveText([
    /Trim the oscillator.*Not reviewed for over a day/s,
    /Tune the filter.*Not reviewed for over a day/s,
  ]);
  await expect(standing(pane(page))).toHaveText(
    "Builder finished this, but no agent has come to review it, so you can do it.",
  );
  await expect(amber(inbox(page))).toHaveCount(0);
  await shot(page, "coordinator-left");

  // Nobody is connected now, which is what counts then.
  await meanwhile(page, () => d.connect(false));
  await expect(rows(page).first()).toContainText("No coordinator is connected");
  // Where the owner checks more now, it is theirs by the level.
  await meanwhile(page, () => d.act({ type: "level", level: "hands-on" }, 1));
  await expect(pane(page)).toContainText("Only you can finish issues here.");
  await expect(rows(page).first()).toContainText("Yours to review");
});

test("what a coordinator has comes after a long list, and the keys go by it (B63)", async ({
  page,
}) => {
  const { d } = await leftToAgents();
  // Finished work the owner has to check, which goes before what an agent may close.
  d.act({ type: "level", level: "checkpoints" }, -40);
  const mine = ["Tune the filter", "Fit the jack", "Label the knob"].map((title) => d.issue(title));
  for (const [i, id] of mine.entries()) d.send(id, "Builder", -30 + i, sent);
  await open(page, d);
  await expectNeedYou(page, 3);
  await expect(rows(page)).toHaveText([
    /Tune the filter/,
    /Fit the jack/,
    /Label the knob/,
    /Trim the oscillator.*Yours to review/s,
  ]);
  // First the filters, then the list, then the fold: as it reads, and as Tab goes.
  await inbox(page).getByRole("combobox", { name: "Order" }).focus();
  await page.keyboard.press("Tab");
  await expect(rows(page).nth(0)).toBeFocused();
  await page.keyboard.press("j");
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await page.keyboard.press("k");
  await expect(rows(page).nth(0)).toBeFocused();
  for (let n = 0; n < 5; n++) await page.keyboard.press("j");
  await expect(rows(page).nth(2)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(looks(page).locator("summary")).toBeFocused();
  // Unfolded, the keys go on into it.
  await page.keyboard.press("Enter");
  await rows(page).nth(2).focus();
  await page.keyboard.press("j");
  await expect(rows(page).nth(3)).toBeFocused();
  await expect(title(page)).toHaveText("Trim the oscillator");
  await shot(page, "coordinator-left-long");
});

test("nothing says that nobody is connected before Hub knows it (B63)", async ({ page }) => {
  const { d } = await leftToAgents();
  d.connect(false);
  d.silent = true;
  await open(page, d);
  const none = "No agent is connected now, so finished work comes to you.";
  await expect(inbox(page)).toContainText(empty);
  await lookAt(page, "Trim the oscillator");
  await expect(rows(page).first()).toContainText("Waiting for a coordinator");
  await expect(standing(pane(page))).toHaveText(theirs);
  await openProject(page);
  await approvalOptions(page);
  await expect(radio(dialog(page), "Delegated")).toBeChecked();
  await expect(dialog(page)).not.toContainText(none);
  await button(dialog(page), "Cancel").click();

  // Hub answers, and now it is known.
  await meanwhile(page, () => {
    d.silent = false;
  });
  await expect(checks(page)).toBeFocused();
  await approvalOptions(page);
  await expect(dialog(page)).toContainText(none);
  await button(dialog(page), "Cancel").click();
  await goTo(page, "Inbox");
  await expect(rows(page).first()).toContainText("No coordinator is connected");
});

test("work on hold says so, and blames no coordinator for it (B63)", async ({ page }) => {
  const { d, ids } = await leftToAgents();
  const id = ids[0] ?? "";
  // An agent can put it on hold too, which must not take it out of the owner's sight.
  d.act({ type: "hold", id, reason: "Waiting for parts" }, -30, "Third");
  await open(page, d, 1280, 2);
  await lookAt(page, "Trim the oscillator");
  await expect(rows(page).first()).toContainText("On hold: Waiting for parts");
  await expect(standing(pane(page))).toHaveText(
    "Builder finished this, but it's on hold, so nobody reviews it until you take it off hold.",
  );
  await expect(strip(pane(page))).toContainText("Why: Waiting for parts");
  await expect(inbox(page)).not.toContainText(/No coordinator|than a day/);
  await expect(accept(page)).toHaveCount(0);
  await shot(page, "coordinator-held");
  await sendBack(page).click();
  await change(page).fill("Fit the parts first");
  await button(pane(page), "Send back").click();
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
  await lookAt(page, "Trim the oscillator");
  // Accepted while the worker may still hold it, with five seconds to take it back.
  await accept(page).click();
  await expect(bar(page)).toContainText("You approved SY-1. Hub saves this in 5 seconds.");
  await expect(title(page)).toHaveText("Tune the filter");
  await button(bar(page), "Undo").click();
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(accept(page)).toBeVisible();
  expect(d.sent).toEqual([]);
  await accept(page).click();
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  expect(d.sent).toEqual([{ type: "close", id: ids[0], request: sentIn[0] }]);

  // The next one goes back, with what has to change and no bug.
  await expect(title(page)).toHaveText("Tune the filter");
  await sendBack(page).click();
  await expect(change(page)).toBeFocused();
  await expect(button(pane(page), "Send back")).toBeDisabled();
  await expect(pane(page)).toContainText("SY-2 goes back to Builder.");
  await button(pane(page), "Cancel").click();
  await expect(sendBack(page)).toBeFocused();
  await sendBack(page).click();
  await change(page).fill("It clicks when I turn it");
  await shot(page, "coordinator-return");
  await button(pane(page), "Send back").click();
  await expect(bar(page)).toContainText("You sent SY-2 back. Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  const back = { type: "return", id: ids[1], request: sentIn[1] };
  expect(d.sent.at(-1)).toEqual({ ...back, note: "It clicks when I turn it" });

  // A coordinator leaves the last one to them while they write. What they had goes along.
  await expect(title(page)).toHaveText("Label the jack");
  await sendBack(page).click();
  await change(page).fill("The label is crooked");
  await meanwhile(page, () => {
    const hand = { type: "answer", id: ids[2], request: sentIn[2], outcome: "approved" };
    const note = "I can't tell which side is up.";
    d.act({ ...hand, note } as Parameters<typeof d.act>[0], 2, "Coordinator");
  });
  await expect(pane(page)).toContainText("Coordinator looked at this and left it to you.");
  await button(pane(page), "Show it").click();
  await expect(accept(page)).toHaveCount(0);
  await expect(pane(page)).toContainText("Coordinator looked at this and left it to you.");
  await expect(pane(page)).toContainText("Coordinator's noteI can't tell which side is up.");
  await expect(pane(page).getByText("I can't tell which side is up.")).toHaveCount(1);
  await expect(pane(page).getByLabel("What went wrong")).toHaveValue("The label is crooked");
  await expectNeedYou(page, 1);
  await shot(page, "coordinator-handed");
  await overview(page);
  // What they accepted is their own word: nobody asks for a second look.
  await expect(lineOf(page, "Closed without your review")).toHaveCount(0);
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
  await lookAt(page, "Trim the oscillator");
  await expect(pane(page)).toContainText("It hums");
  await expect(pane(page)).toContainText("SY-2 It hums: stays open");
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
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  await openProject(page);
  await projectIssues(page);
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
  const on = await onItem(page, "Trim the oscillator");
  await expect(button(on, "Approve and close")).toHaveCount(0);
  await work(issue(page));
  await button(on, "Review it myself").click();
  await expect(issue(page)).toContainText("Part of SY-R1, 0 of 2 issues built.");
  await expect(button(issue(page), "Approve and close")).toBeVisible();
  await goTo(page, "Inbox");
  await lookAt(page, "Trim the oscillator");
  // One of two: what it is part of, as on any check, and nothing more.
  await expect(pane(page)).toContainText("Part of SY-R1, 0 of 2 issues built.");
  await expect(button(await moreAbout(page), "Open SY-R1")).toBeVisible();
  await button(pane(page), "Review it myself").click();
  await expect(accept(page)).toHaveAccessibleDescription("If you approve, SY-1 is done.");
  // The other one is finished, and then this is the last.
  await meanwhile(page, () => d.move(log, "Done", 1));
  const last = "If you approve, SY-1 is done. SY-R1 still needs your review after that.";
  await expect(pane(page)).toContainText("Part of SY-R1, 1 of 2 issues built.");
  await expect(pane(page)).toContainText(last);
  await expect(accept(page)).toHaveAccessibleDescription(last);
  await onItem(page, "Trim the oscillator");
  await expect(issue(page)).toContainText("Part of SY-R1, 1 of 2 issues built.");
  await expect(standing(issue(page)).locator("..").locator("..")).toContainText(last);
  await expect(button(issue(page), "Approve and close")).toHaveAccessibleDescription(last);
  await goTo(page, "Inbox");
  await lookAt(page, "Trim the oscillator");
  await expect(strip(pane(page))).toContainText(
    "Only you can finish this, since it may be the last issue for SY-R1.",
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
  await expect(accept(page)).toHaveCount(0);
  await expect(strip(pane(page))).toContainText("Why: Waiting for parts");
  await expect(pane(page)).not.toContainText(last);
  await meanwhile(page, () => d.act({ type: "unhold", id: trim }, 3));
  await expect(accept(page)).toBeEnabled();
  await accept(page).click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText(
    "You approved SY-1. It's closed now. SY-R1 still needs your review.",
  );
  await button(bar(page), "Review").click();
  await expect(view(page).locator("#requirement")).toContainText("Stay in tune");
  await expect(view(page)).toContainText(
    "Everything for this is built, but you haven't reviewed it yet.",
  );
  await expect(button(view(page), "Mark as met…")).toBeVisible();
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
  // Nobody could check them, so they are the owner's. Now someone could.
  d.connect();
  /** The owner takes it back in another window, and Builder sends it once more. */
  const again = (id: string) => () => {
    d.move(id, "Doing", 1);
    d.send(id, "Builder", 2, { ...sent, changed: "It is quieter now." });
  };
  await open(page, d);
  await expect(title(page)).toHaveText("Trim the oscillator");
  await button(pane(page), "Send back to fix…").click();
  await pane(page).getByLabel("What went wrong").fill("It hums at 50 Hz");
  await button(pane(page), "Send back").click();
  await expect(bar(page)).toContainText("You sent SY-1 back. Hub saves this in 5 seconds.");
  await meanwhile(page, again(trim));
  await page.clock.runFor(1000);
  const moved = "again, and this time a coordinator reviews it, so your answer wasn't saved.";
  await expect(bar(page)).toContainText(`Builder finished SY-1 ${moved} Your note is kept.`);
  await shot(page, "coordinator-instead");
  await button(bar(page), "Open the new review").click();
  await expect(standing(pane(page))).toHaveText(theirs);
  await expect(title(page)).toHaveText("Trim the oscillator");
  await expect(change(page)).toHaveValue("It hums at 50 Hz");
  await button(pane(page), "Send back").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You sent SY-1 back. It's back with Builder.");
  expect(d.sent.at(-1)).toMatchObject({ type: "return", id: trim, note: "It hums at 50 Hz" });

  // A Pass has nothing to take along, and the pane that is still open says the same.
  await openRow(page, "Label the knob");
  await expect(button(pane(page), "Approve and close")).toBeVisible();
  await meanwhile(page, again(knob));
  await expect(pane(page)).toContainText(
    "Builder finished SY-2 again, and this time a coordinator reviews it.",
  );
  await button(pane(page), "Open the new review").click();
  await expect(standing(pane(page))).toHaveText(theirs);
  await expect(pane(page)).toContainText("What changedIt is quieter now.");
  await button(pane(page), "Review it myself").click();
  await expect(accept(page)).toBeEnabled();
});

test("a double click accepts one piece, and opens the form to return one (B63)", async ({
  page,
}) => {
  const { d, ids } = await leftToAgents(["Trim the oscillator", "Tune the filter", "Fit the jack"]);
  await open(page, d, 1280, 2);
  await lookAt(page, "Trim the oscillator");
  await expect(title(page)).toHaveText("Trim the oscillator");
  await accept(page).dblclick();
  await expect(bar(page)).toContainText("You approved SY-1. Hub saves this in 5 seconds.");
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  // The second press answered nothing, whatever stood under it by then.
  await expect(title(page)).toHaveText("Tune the filter");
  await expect(accept(page)).toBeEnabled();
  await page.clock.runFor(6000);
  expect(d.sent.map((one) => (one as { id: string }).id)).toEqual([ids[0]]);

  await sendBack(page).dblclick();
  await expect(change(page)).toBeFocused();
  await expect(button(pane(page), "Send back")).toBeVisible();
  await change(page).fill("It clicks");
  await button(pane(page), "Send back").dblclick();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You sent SY-2 back. It's back with Builder.");
  await expect(title(page)).toHaveText("Fit the jack");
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
  await projectCard(page, "Synth");
  await fits(page, 360);
  await goTo(page, "Inbox");
  await worthALook(page);
  await fits(page, 360, inbox(page));
  // What the row is about can be read whole.
  const line = rows(page).first().getByText("Not reviewed for over a day", { exact: true });
  await expect(line).toBeVisible();
  expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await openRow(page, long);
  await expect(title(page)).toContainText(long);
  await fits(page, 360, pane(page));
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
  const row = (await unchecked(page)).getByRole("listitem");
  await expect(row).toContainText(`Coordinator says “${helper}” did the work`);
  await fits(page, 360);
  await shot(page, "coordinator-long-closed");
  await button(row, new RegExp(long)).click();
  await fold(page, "History");
  const history = issue(page).getByRole("article").filter({ hasText: helper });
  await expect(history).toBeVisible();
  await fits(page, 360);
  await fits(page, 360, issue(page));
  await shot(page, "coordinator-long-history");
});

test("work that waits for a coordinator is settled in its panel too (B63)", async ({ page }) => {
  const { d, ids, checks: sentIn } = await leftToAgents();
  await open(page, d);
  const on = await onItem(page, "Trim the oscillator");
  await expect(on).toContainText("waiting for a coordinator");
  await fold(page, "Assignment");
  await expect(issue(page).locator(".owner-check small")).toHaveText(
    "Another agent may close this.",
  );
  await fold(page, "History");
  // Whoever has it is said first, and their own check is one press away.
  await expect(button(issue(page), "Approve and close")).toHaveCount(0);
  await button(issue(page), "Review it myself").click();
  await expect(button(issue(page), "Approve and close")).toHaveCount(1);
  await expect(button(issue(page), "Send back")).toHaveCount(0);
  await button(issue(page), "Approve and close").click();
  await page.clock.runFor(5200);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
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
  await openClosed(page, /Label the jack$/);
  await expect(pane(page)).toContainText("Coordinator says “code-review” did the work.");
  await openRow(page, "Stay in tune");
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
  await openPart(page, "Work sessions");
  const panel = view(page).getByRole("region", { name: "Work session", exact: true });
  await expect(panel.getByRole("region", { name: "In review" })).toContainText(
    "Waiting for a coordinator",
  );
  await expect(amber(panel)).toHaveCount(0);
  await shot(page, "coordinator-session");
  await page.clock.fastForward("30:00");
  const last = view(page).getByRole("region", { name: "Last work session" });
  await button(last, "Show summary").click();
  const waiting = last.getByRole("region", { name: "Finished, not reviewed" });
  await expect(waiting).toContainText("Waiting for a coordinator");
  await expect(waiting).not.toContainText("Waiting for your");
  const closed = last.getByRole("region", { name: "Closed by an agent, not reviewed by you" });
  await expect(closed).toContainText("Coordinator says “code-review” did the work");
});

test("the dialog says when no agent could check (B63)", async ({ page }) => {
  const { d } = await leftToAgents();
  d.connect(false);
  await open(page, d);
  await openProject(page);
  await approvalOptions(page);
  const box = dialog(page);
  const none = "No agent is connected now, so finished work comes to you.";
  await expect(radio(box, "Delegated")).toBeChecked();
  await expect(radio(box, "Delegated")).toHaveAccessibleDescription(
    "Questions and problems still come to you.",
  );
  await expect(box.getByRole("status").filter({ hasText: none })).toBeVisible();
  // With no agent to choose, the window doesn't ask which one.
  await expect(box.getByRole("combobox", { name: "Which agent?" })).toHaveCount(0);
  await shot(page, "dialog-nobody");
  // Leaving it says what becomes of the work that waits, before anything is saved.
  await radio(box, "Checkpoints").check();
  await expect(box).not.toContainText(none);
  await expect(waits(page)).toHaveText("1 finished issue is in your Inbox too now.");
  await shot(page, "dialog-leaving");
  await button(box, "Save").click();
  await expect(checks(page)).toHaveText("You, except small things");
  // A coordinator connects, and the dialog promises what will happen then.
  await meanwhile(page, () => d.connect());
  await approvalOptions(page);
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
    await fits(page, width);
    await looks(page).locator("summary").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(title(page)).toBeFocused();
    await expect(title(page)).toHaveText("Trim the oscillator");
    await fits(page, width, pane(page));
    await shot(page, `coordinator-${width}`);
    await page.keyboard.press("j");
    await expect(title(page)).toHaveText("Tune it");
    await page.keyboard.press("k");
    await page.keyboard.press("a");
    await expect(accept(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(bar(page)).toContainText("You approved SY-1. Hub saves this in 5 seconds.");
    await page.clock.runFor(5200);
    await expect(title(page)).toHaveText("Tune it");
    await page.keyboard.press("d");
    await expect(change(page)).toBeFocused();
    await page.keyboard.type("Too quiet");
    await fits(page, width, pane(page));
    await button(pane(page), "Send back").press("Enter");
    await expect(bar(page)).toContainText("You sent SY-2 back. Hub saves this in 5 seconds.");
    await page.clock.runFor(5200);
    expect(d.sent).toEqual([
      { type: "close", id: ids[0], request: sentIn[0] },
      { type: "return", id: ids[1], request: sentIn[1], note: "Too quiet" },
    ]);
    // Nothing waits now, and focus still has a place.
    await expect(rows(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await expect(looks(page)).toHaveCount(0);
  });

test("a key pressed just as the next request opens is heard at 360 pixels (B63, B126)", async ({
  page,
}) => {
  const { d } = await leftToAgents(["Trim the oscillator", "Tune it"]);
  await open(page, d, 360, 2);
  await looks(page).locator("summary").focus();
  await page.keyboard.press("Enter");
  await rows(page).first().press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveText("Trim the oscillator");
  // Hub draws and then moves the focus in steps, and a key can come between any two of them.
  for (let steps = 0; steps < 10; steps++) {
    await page.evaluate(async (steps) => {
      const press = (key: string) =>
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
      const step = () =>
        new Promise((done) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = done;
          port2.postMessage(0);
        });
      press("j");
      while (document.querySelector(".inbox-detail h2")?.textContent !== "Tune it") await null;
      for (let i = 0; i < steps; i++) await step();
      press("k");
      await null;
      press("a");
    }, steps);
    await expect(accept(page), `after ${steps} steps`).toBeFocused();
    await expect(title(page)).toHaveText("Trim the oscillator");
  }
});
