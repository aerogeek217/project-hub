import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { CoordinatorDesk } from "./fixtures/coordinator-desk";
import { openPart, openProject, settingsButton, view } from "./fixtures/nav";

/* The one agent that finishes what others did (B138, W25), on screen. A stubbed desktop answers by
   the rules every write follows, on a synthetic project. */
const at = new Date(2026, 11, 22, 12);
const only = "Only Planner may finish what other agents did. What Planner did itself comes to you.";
const gone = "Planner isn't connected, so finished work comes to you.";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/coordinator-${name}.png` });

async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/coordinator-desk")>(
    fileURLToPath(new URL("./fixtures/coordinator-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.CoordinatorDesk(at);
}
async function open(page: Page, d: CoordinatorDesk, size = { width: 1280, height: 740 }) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects?.() }),
        work: (cmd: unknown) => hub.hubWork?.(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings?.(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants?.(), events: [], changes }),
        images: async () => ({ type: "read", problem: "gone" }),
      },
    });
  });
  await page.setViewportSize(size);
  await page.goto("/");
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
const checks = (page: Page) => view(page).locator(".checks-button");
const dialog = (page: Page) => page.getByRole("dialog", { name: "How much you check in Synth" });
const starting = (page: Page) =>
  page.getByRole("dialog", { name: "Start a work session in Synth" });

const find = (page: Page) =>
  starting(page).getByRole("combobox", { name: /^Work in this session/ });
const found = (page: Page) =>
  starting(page).getByRole("listbox", { name: "Work" }).getByRole("option");
/** Opens the form that starts a session, from the Details of the project. */
async function begin(page: Page) {
  await openProject(page);
  await openPart(page, "Work sessions");
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(starting(page)).toBeVisible();
}
/** How many pixels of the form are out of sight, in it or below the window. */
const hidden = (page: Page) =>
  starting(page).evaluate((root) => {
    const parts = root.querySelector(".session-start-parts") ?? root;
    const under = Math.max(0, root.getBoundingClientRect().bottom - innerHeight);
    return under + parts.scrollHeight - parts.clientHeight;
  });

test("the owner names who may finish work, for a project and for all of them (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const lead = dialog(page).getByRole("combobox", { name: "Coordinator" });
  await expect(lead.locator("option")).toHaveText([
    "Same as my other projects (any agent with full access)",
    "Planner",
    "Scout",
  ]);
  await lead.selectOption("Planner");
  await expect(dialog(page)).toContainText(only);
  // Where only the owner finishes work there's nobody to choose.
  await dialog(page)
    .getByRole("radio", { name: /^You check everything/ })
    .check();
  await expect(lead).toHaveCount(0);
  await dialog(page)
    .getByRole("radio", { name: /^Your coordinator checks/ })
    .check();
  await expect(lead).toHaveValue("Planner");
  await lead.scrollIntoViewIfNeeded();
  await shot(page, "check");
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(d.sent).toEqual([{ type: "level", level: "delegated", coordinator: "Planner" }]);

  // Its access ends: the choice stays and says what that means.
  await meanwhile(page, () => d.who({ Scout: true }));
  await checks(page).click();
  await expect(lead).toHaveValue("Planner");
  await expect(dialog(page)).toContainText(gone);
  await page.keyboard.press("Escape");

  await settingsButton(page).click();
  const box = page.getByRole("dialog", { name: "Settings" });
  await box.getByRole("button", { name: "How much you check", exact: true }).click();
  await expect(box).toContainText(/finished work, .?Planner.? coordinates/);
  const every = box.getByRole("combobox", { name: "Coordinator" });
  await expect(every.locator("option")).toHaveText(["Any agent with full access", "Scout"]);
  await every.selectOption("Scout");
  await shot(page, "settings");
  await box.getByRole("button", { name: "Save settings", exact: true }).click();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "checkpoints", coordinator: "Scout" });
  await checks(page).click();
  await expect(lead.locator("option").first()).toHaveText("Same as my other projects (Scout)");
});

test("some work is left to one agent, all on one screen (B138)", async ({ page }) => {
  const d = await desk();
  d.who({ Planner: true, Scout: false });
  const { redesign } = d.checkout();
  await open(page, d);
  await begin(page);
  await shot(page, "start-empty");
  await expect(find(page)).toBeFocused();
  await find(page).fill("redes");
  await expect(found(page)).toHaveText(["SY-1 Checkout redesignEpic, 9 open issues"]);
  await shot(page, "start-find");
  await find(page).press("Enter");
  // The usual choices are made. Only the owner says how long (ADR 0051).
  const start = starting(page);
  await expect(start.getByRole("list", { name: "Picked for this session" })).toHaveText(
    "SY-1 Checkout redesign, 9 open issues",
  );
  await expect(start.getByRole("combobox", { name: "Coordinator" })).toHaveValue("Planner");
  const level = start.getByRole("combobox", { name: "How much you check" });
  await expect(level.locator("option:checked")).toHaveText("Planner checks finished work");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText("Say how long, or until when.");
  await start.getByRole("button", { name: "8 hours" }).click();
  await expect(start.getByRole("region", { name: "What still comes to you" })).toContainText(
    "SY-10, marked “I check this myself”",
  );
  const says = start.locator(".session-effect");
  await expect(says).toContainText(
    "Until the session ends, only you and Planner can finish this work. The rest of the project stays as it is.",
  );
  await expect(says).toContainText("That's 8 h from now.");
  // Nothing of it has to be scrolled, also with the longest words there can be.
  await level.selectOption("You check finished work");
  await level.selectOption("Planner checks finished work");
  expect(await hidden(page)).toBe(0);
  await shot(page, "start");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start).toHaveCount(0);
  expect(d.sent.at(-1)).toMatchObject({
    action: {
      objectives: ["Checkout redesign"],
      coordinator: { name: "Planner" },
      package: { level: "delegated", items: [redesign] },
    },
  });
  const left = view(page).locator(".session-facts > div").filter({ hasText: "Work in this" });
  await expect(left.locator("dd")).toHaveText(
    "Checkout redesign9 open issues. Planner checks finished work.",
  );
  await expect(view(page).getByRole("heading", { name: "Work session" })).toBeFocused();
  await shot(page, "open");
});

test("a few issues are picked by number or name, and the start says what it changes (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  const { ids, mine, redesign } = d.checkout();
  d.act({ type: "level", level: "hands-on", capability: redesign }, -200);
  await open(page, d);
  await begin(page);
  const start = starting(page);
  // Epics first, before anything is typed.
  await find(page).press("ArrowDown");
  await expect(found(page)).toHaveText([
    "SY-1 Checkout redesignEpic, 9 open issues",
    "SY-11 SearchEpic, 1 open issue",
  ]);
  await find(page).press("Escape");
  await expect(found(page)).toHaveCount(0);
  await expect(start).toBeVisible();
  await find(page).fill("nothing like it");
  await expect(start.getByRole("listbox")).toHaveText("Nothing open goes by that.");
  await find(page).fill("2");
  await expect(found(page).first()).toContainText("SY-2 Shorten the address form");
  await find(page).press("Enter");
  await find(page).fill("sy-10");
  await found(page).first().click();
  await expect(find(page)).toBeFocused();
  // An epic would take their place, so it isn't offered any more.
  await find(page).fill("e");
  await expect(found(page).first()).not.toContainText("Epic");
  await find(page).press("Escape");
  // Two could coordinate, and nothing says which.
  const lead = start.getByRole("combobox", { name: "Coordinator" });
  await expect(lead).toHaveValue("");
  await start.getByRole("button", { name: "2 hours" }).click();
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText("Choose the agent that coordinates this work.");
  await lead.selectOption("Planner");
  await expect(start).toContainText(
    "You check everything in Checkout redesign now. Until this session ends, Planner checks finished work, and agents start without a plan.",
  );
  await expect(start).toContainText("SY-10, marked “I check this myself”");
  expect(await hidden(page)).toBe(0);
  await shot(page, "start-issues");
  // Closed to look elsewhere, it's as it was. With everything checked by the owner, it says so.
  await page.keyboard.press("Escape");
  await expect(start).toHaveCount(0);
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(start.getByRole("list", { name: "Picked for this session" })).toContainText("SY-10");
  await start
    .getByRole("combobox", { name: "How much you check" })
    .selectOption("You check everything");
  await expect(start).toContainText("Until the session ends, only you can finish this work.");
  await expect(start).not.toContainText("agents start without a plan");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start).toHaveCount(0);
  expect(d.sent.at(-1)).toMatchObject({
    action: { package: { level: "hands-on", items: [ids[0], mine] } },
  });
  await expect(view(page).locator(".session-facts")).toContainText(
    "2 issues2 open issues. You check everything.",
  );
});

test("a start with no agent to choose, or one that isn't there, says so on a narrow page (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.checkout();
  await open(page, d, { width: 390, height: 844 });
  await begin(page);
  const start = starting(page);
  const none =
    "There's no agent to choose yet. Give one full access under Agent access, and its name shows here.";
  await expect(start).toContainText(none);
  await find(page).fill("sy-1");
  await find(page).press("Enter");
  await start.getByRole("button", { name: "4 hours" }).click();
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText(none);
  await meanwhile(page, () => d.who({ Planner: false }));
  await expect(start.getByRole("combobox", { name: "Coordinator" })).toHaveValue("Planner");
  await expect(start).toContainText(gone);
  await shot(page, "start-narrow");
  expect(await start.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await start.getByRole("button", { name: "Cancel" }).click();
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(start.getByRole("list", { name: "Picked for this session" })).toHaveCount(0);
});
