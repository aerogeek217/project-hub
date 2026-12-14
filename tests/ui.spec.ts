import { expect, test } from "@playwright/test";

test("demo works offline after loading", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator(".grid .card")).toHaveCount(6);
  await expect
    .poll(() =>
      page
        .locator(".art img")
        .evaluateAll((images) => images.every((i) => (i as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/portfolio.png", fullPage: true });
  await context.setOffline(true);
  await page.getByRole("button", { name: "List view" }).click();
  await page.getByRole("button", { name: /Active 3/ }).click();
  await expect(page.locator(".list .card")).toHaveCount(3);
  await page.getByRole("searchbox").fill("filter");
  await page.getByRole("button", { name: /Pocket Synth/ }).click();
  await expect(page.getByRole("dialog")).toContainText("oscillator");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("searchbox").fill("nonsense");
  await page.getByText("Clear filters").click();
  await expect(page.locator(".card")).toHaveCount(6);
});
test("narrow screens fit the portfolio", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.locator(".card")).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
test("invalid bridge output fails closed", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, { portfolio: { list: async () => ({ version: 999, projects: [] }) } }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Could not open");
  await expect(page.locator(".card")).toHaveCount(0);
});

test("create with just a title, edit resume fields, inspect history and reload", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Title").fill("  ");
  await expect(page.getByRole("button", { name: "Create project" })).toBeDisabled();
  await page.getByLabel("Title").fill("Studio clock");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByRole("button", { name: /Studio clock/ }).click();
  await page.getByRole("button", { name: "Edit project" }).click();
  await page.getByLabel("Title").fill("Workshop clock");
  await page.getByLabel("Categories").fill("Electronics, Art");
  await page.getByLabel("Tags").fill("brass, led");
  await page.getByRole("combobox", { name: "Status" }).selectOption("Paused");
  await page.getByLabel("Next action").fill("Buy parts");
  await page.screenshot({ path: "test-results/editor.png" });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: /Workshop clock/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Buy parts");
  await page.getByText("Change history", { exact: false }).click();
  await expect(page.getByRole("dialog")).toContainText("Studio clock");
});
