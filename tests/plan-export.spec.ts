import { expect, test } from "@playwright/test";
import type { PlanReply, PlanRequest } from "../packages/contracts/plans";
import { openHub } from "./fixtures/hub-page";
import { openProject, ready, view } from "./fixtures/nav";

/** Export plan… in a project's Details, with a stubbed desktop (B228, PH-144). */
const look = {
  text: `# Radio\n\n${"A line of the plan with <b>no</b> meaning.\n".repeat(80)}`,
  ...{ open: 12, done: 1, decisions: 5, files: 3, github: true },
};
for (const width of [1280, 390])
  test(`the owner reads the plan and saves it, at ${width} pixels`, async ({ page }) => {
    const asked: PlanRequest[] = [];
    const replies: PlanReply[] = [
      { problem: "failed" },
      { problem: "failed", left: `D:\\Radio\\HUB-PLAN.md.${"0123abcd-".repeat(4)}ef.tmp` },
      {},
      { saved: { file: "D:\\Radio\\HUB-PLAN.md", folder: "HUB-PLAN-files", files: 2, lost: 1 } },
    ];
    const hub = await openHub(page, {
      size: { width, height: 800 },
      also: {
        projects: () => ({ type: "removed", projects: [] }),
        exportPlan(input: unknown) {
          const request = input as PlanRequest;
          asked.push(request);
          return request.do === "look" ? { look } : request.do === "save" ? replies.shift() : {};
        },
      },
      before: (hub) => {
        hub.grants = [];
        hub.issue("Filter sweep");
      },
    });
    await ready(page);
    await openProject(page, "Radio");
    await view(page).getByRole("button", { name: "Export plan…" }).click();
    const dialog = page.getByRole("dialog", { name: "Export plan" });
    await expect(dialog).toContainText(
      "Hub writes the plan of Radio to a text file that anyone can read. It has 12 open issues in full, the result of 1 finished issue and 5 decisions. 3 pictures and files go in a folder next to it.",
    );
    await expect(dialog).toContainText("If the repository is public, everyone can read the plan");
    await expect(dialog.locator("pre")).toContainText("with <b>no</b> meaning.");
    await page.screenshot({ path: `test-results/plan-export-${width}.png` });
    // All of it is in the window, and only the text scrolls.
    const fits = await dialog.evaluate(
      (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().bottom <= innerHeight,
    );
    expect(fits).toBe(true);
    const save = dialog.getByRole("button", { name: "Save as…" });
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Hub couldn't save the plan there. Choose another folder and try again.",
    );
    // One that Hub couldn't delete is named, and the name fits (PH-185).
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveText(
      `Hub couldn't save the plan there. Choose another folder and try again. An unfinished copy is still there, so delete it yourself: D:\\Radio\\HUB-PLAN.md.${"0123abcd-".repeat(4)}ef.tmp`,
    );
    await page.screenshot({ path: `test-results/plan-export-left-${width}.png` });
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    // Closing the system's window says nothing.
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await save.click();
    await expect(dialog.getByRole("status")).toHaveText(
      "Saved as D:\\Radio\\HUB-PLAN.md. The pictures and files are in HUB-PLAN-files next to it.1 picture is missing, because Hub's own copy is gone or damaged.",
    );
    await dialog.getByRole("button", { name: "Show in folder" }).click();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    // It is offered before the project goes, and then nothing is removed.
    await view(page).getByRole("button", { name: "Remove from Hub…" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Export its plan first…" })
      .click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(asked.map((one) => one.do)).toEqual([
      "look",
      "save",
      "save",
      "save",
      "save",
      "show",
      "look",
    ]);
    hub.close();
  });
