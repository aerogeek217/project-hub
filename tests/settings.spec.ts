import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { ServerState } from "../packages/contracts/joined";
import type { LinksState } from "../packages/contracts/links";
import type { Preferences } from "../packages/contracts/preferences";
import type { PublishingState } from "../packages/contracts/publishing";
import { openHub } from "./fixtures/hub-page";
import { openSettings, ready, settingsButton } from "./fixtures/nav";

/* The page of Settings itself (PH-97): all sections in sight, one open beside them, and nothing
   that was typed or chosen is lost on the way. What each section does has tests of its own. */

const names = [
  "Approvals",
  "Agents",
  "Statuses and labels",
  "Publishing",
  "AI providers",
  "Sync",
  "Backup",
];
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const menu = (page: Page) =>
  settings(page).getByRole("navigation", { name: "Sections of Settings" }).getByRole("button");
/** How far something scrolls, sideways and down. */
const hidden = (of: Locator) =>
  of.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);

/** Hub with everything that a section depends on, all of it made up. */
async function open(page: Page, size = { width: 1280, height: 720 }) {
  // Vite loads it: Playwright's own loader can't resolve what the contracts build on.
  const { module } = await runnerImport<typeof import("../packages/contracts/preferences")>(
    fileURLToPath(new URL("../packages/contracts/preferences.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  let stored: Preferences = module.defaults();
  await openHub(page, {
    size,
    also: {
      preferences: async (input) => {
        if (input) stored = { ...(input as Preferences), revision: stored.revision + 1 };
        return stored;
      },
      publishing: async (): Promise<PublishingState> => ({ secure: true, domain: null }),
      server: async (): Promise<ServerState> => ({
        secure: true,
        at: { state: "none", name: "Desk" },
      }),
      links: async (): Promise<LinksState> => ({ on: true, state: "listening" }),
    },
  });
  await ready(page);
}

test("every section is in sight without scrolling, also with larger text (PH-97)", async ({
  page,
}) => {
  await open(page);
  await settingsButton(page).click();
  // Text at 150% leaves the page two thirds of the window.
  for (const size of [
    { width: 1280, height: 720 },
    { width: 853, height: 480 },
  ]) {
    await page.setViewportSize(size);
    await expect(menu(page)).toHaveText(names);
    for (const name of names)
      await expect(menu(page).filter({ hasText: name })).toBeInViewport({ ratio: 1 });
    expect(await hidden(settings(page).locator(".settings-side"))).toEqual([0, 0]);
  }
});

test("each section opens in one press and nothing in it is cut off (PH-97)", async ({ page }) => {
  await open(page);
  await settingsButton(page).click();
  for (const size of [
    { width: 1280, height: 720 },
    { width: 768, height: 600 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(size);
    for (const name of names) {
      await menu(page).filter({ hasText: name }).click();
      await expect(menu(page).filter({ hasText: name })).toHaveAttribute("aria-current", "true");
      await expect(settings(page).getByRole("heading", { level: 3, name }).first()).toBeVisible();
      const body = settings(page).locator(".settings-body:not([hidden])");
      await expect(body).toHaveCount(1);
      expect((await hidden(body))[0], `${name} at ${size.width}`).toBeLessThanOrEqual(0);
      expect((await hidden(settings(page)))[0]).toBeLessThanOrEqual(0);
    }
  }
});

test("what is typed and chosen stays while another section is open (PH-97)", async ({ page }) => {
  await open(page);
  const box = await openSettings(page, "Statuses and labels", "Priorities");
  await box.getByRole("textbox", { name: "Name 1", exact: true }).fill("Drop everything");
  await box.getByRole("button", { name: "Add priority" }).click();
  await box.getByLabel("New name").fill("Someday");
  await box.getByRole("button", { name: "Approvals", exact: true }).click();
  await box.getByRole("radio", { name: "An agent", exact: true }).check();
  await box.getByRole("button", { name: "Backup", exact: true }).click();
  // Neither is saved, and the menu says so from everywhere.
  await expect(box.getByRole("button", { name: "Approvals, not saved" })).toBeVisible();
  await box.getByRole("button", { name: "Statuses and labels, not saved" }).click();
  await expect(box.getByRole("tab", { name: "Priorities" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(box.getByRole("textbox", { name: "Name 1", exact: true })).toHaveValue(
    "Drop everything",
  );
  await expect(box.getByLabel("New name")).toHaveValue("Someday");
  // A name that is typed and not added isn't dropped by saving either.
  await box.getByRole("button", { name: "Save settings" }).click();
  await expect(box.getByRole("alert")).toHaveText(
    "You typed a new name but haven't added it yet. Press Add, or close the field.",
  );
  await box.getByRole("button", { name: "Add", exact: true }).click();
  await box.getByRole("button", { name: "Save settings" }).click();
  await expect(box).toHaveCount(0);
  await openSettings(page, "Approvals");
  await expect(box.getByRole("radio", { name: "An agent", exact: true })).toBeChecked();
  await box.getByRole("button", { name: "Statuses and labels" }).click();
  await box.getByRole("tab", { name: "Priorities" }).click();
  await expect(box.getByRole("textbox", { name: "Name 1", exact: true })).toHaveValue(
    "Drop everything",
  );
});

test("the whole page works by keyboard (PH-97)", async ({ page }) => {
  await open(page);
  await settingsButton(page).focus();
  await page.keyboard.press("Enter");
  const lists = menu(page).filter({ hasText: "Statuses and labels" });
  for (let i = 0; i < 12 && !(await lists.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(lists).toBeFocused();
  await page.keyboard.press("Enter");
  const tab = (name: string) => settings(page).getByRole("tab", { name });
  // The tabs are one stop, and the arrows go from one to the next.
  await tab("Project statuses").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab("Priorities")).toBeFocused();
  await expect(tab("Priorities")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tab("Roadmap columns")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tab("Project statuses")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(settingsButton(page)).toBeFocused();
});
