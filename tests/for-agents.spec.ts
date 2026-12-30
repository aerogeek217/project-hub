import { expect, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { issue, ready } from "./fixtures/nav";

/** The part for agents in an issue is one click away (B232, PH-127). */
const text =
  "The kettle whistles too late.\n\n**Done when**\n\n- It whistles at once.\n\n---\n\n## For agents\n\nLook at `whistle()` first.";
for (const width of [1280, 390])
  test(`an issue opens with what is written for the owner, at ${width} pixels`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      size: { width, height: 800 },
      before: (hub) => {
        hub.issue("Whistle in time", hub.id, { description: text });
        hub.issue("Boil faster", hub.id, {
          description: "Boil it.\n\n## For agents\n\nMore watts.",
        });
      },
    });
    await ready(page);
    const open = async (title: string) => {
      await page.keyboard.press("Control+k");
      await page.getByRole("combobox", { name: /^Search projects/ }).fill(title);
      await page.getByRole("option", { name: new RegExp(title) }).click();
      await expect(issue(page)).toContainText(title);
    };
    await open("Whistle in time");
    const fold = issue(page).locator("details", { hasText: "For agents" });
    await expect(issue(page)).toContainText("It whistles at once.");
    await expect(issue(page).getByText("whistle()")).toHaveCount(0);
    await expect(issue(page).locator("hr")).toHaveCount(0);
    // A list looks like one.
    const list = issue(page).locator(".md ul").first();
    await expect(list).toHaveCSS("list-style-type", "disc");
    await expect(list).toHaveCSS("padding-left", "22px");
    await page.screenshot({ path: `test-results/for-agents-${width}.png` });
    await fold.locator("summary").click();
    await expect(issue(page).getByText("whistle()")).toBeVisible();
    // Another issue has a fold of its own.
    await open("Boil faster");
    await expect(issue(page)).toContainText("Boil it.");
    await expect(issue(page).getByText("More watts.")).toHaveCount(0);
    hub.close();
  });
