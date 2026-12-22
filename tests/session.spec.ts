import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";

/* The work session on the project page (PH-9), in the browser demo with synthetic data. */
const nine = Date.parse("2026-12-21T14:00:00.000Z");
const view = (page: Page) => page.locator("main > .page");
/** The fixture runs the real rules, which import folders as Vite resolves them. */
const fixture = async () =>
  (
    await runnerImport<typeof import("./fixtures/session")>(
      fileURLToPath(new URL("./fixtures/session.ts", import.meta.url)),
    )
  ).module;
async function open(page: Page, project: Project, minutes: number, zone = {}) {
  await page.clock.install({ time: nine + minutes * 60_000 });
  await page.setViewportSize({ width: 1280, height: 900, ...zone });
  await page.addInitScript((p) => {
    if (!localStorage.getItem("hub.demo.v2"))
      localStorage.setItem("hub.demo.v2", JSON.stringify({ version: 2, projects: [p] }));
  }, project);
  await page.goto("/");
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: "Pocket Synth", exact: true })
    .click();
}
test("a project without a work session shows none (PH-9)", async ({ page }) => {
  await open(page, (await fixture()).quiet(), 5);
  await expect(view(page).getByRole("heading", { name: "Areas" })).toBeVisible();
  await expect(view(page).getByText("work session")).toHaveCount(0);
});

test("the last session's closing handoff opens on the project page (PH-9)", async ({ page }) => {
  await open(page, (await fixture()).ended(), 200);
  const panel = view(page).getByRole("region", { name: "Last work session" });
  await expect(panel).toContainText("Ended 2026-12-21 11:00");
  await expect(panel).toContainText("1 not confirmed · 1 delivered · 1 not started");
  const button = panel.getByRole("button", { name: "Show closing handoff" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  // By keyboard, as anything else on the page.
  await button.focus();
  await page.keyboard.press("Enter");
  const hide = panel.getByRole("button", { name: "Hide closing handoff" });
  await expect(hide).toBeFocused();
  await expect(panel).toContainText("2026-12-21, 09:00 to 11:00 (America/New_York).");
  await expect(panel).toContainText("Ship the filter");
  const silent = panel.getByRole("region", { name: "Not confirmed as stopped" });
  await expect(silent).toContainText("Knob labels");
  await expect(silent).toContainText("Last heard from Builder 09:02, a report was due 09:22");
  await expect(silent).toContainText("It may still be running.");
  const delivered = panel.getByRole("region", { name: "Delivered, not checked yet" });
  for (const text of [
    "abc1234",
    "Scope trace",
    "Windows build",
    "skipped tests",
    "Waits for your check",
  ])
    await expect(delivered).toContainText(text);
  await expect(panel.getByRole("region", { name: "Accepted" })).toHaveCount(0);
  await expect(panel.getByRole("region", { name: "Where to go on" })).toContainText(
    "Needs a new work session and a new assignment",
  );
  await expect(panel).toContainText("Hub doesn't record whether delivered work was merged");
  // It leads to the item.
  await delivered.getByRole("button", { name: /Filter sweep/ }).click();
  await expect(view(page).getByRole("heading", { name: "Filter sweep" }).first()).toBeVisible();
});

test("work accepted later updates the handoff, on a narrow window (PH-9)", async ({ page }) => {
  await open(page, (await fixture()).updated(), 400, { width: 390, height: 844 });
  const panel = view(page).getByRole("region", { name: "Last work session" });
  await panel.getByRole("button", { name: "Show closing handoff" }).click();
  await expect(panel.getByRole("note")).toContainText(
    "Updated since it ended: 1 later entry, the last 14:00 by Owner.",
  );
  await expect(panel.getByRole("region", { name: "Accepted" })).toContainText(
    "Accepted 14:00 by Owner",
  );
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});
