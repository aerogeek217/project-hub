import { expect, test } from "@playwright/test";
import { desk, open } from "./fixtures/idea-page";
import { row } from "./fixtures/inbox";
import { openInbox } from "./fixtures/inbox-page";
import { view } from "./fixtures/nav";

/* What a fresh reader found wrong with the new words on the screen (PH-88, B183). Made up. */

test("a kind that waits has its color in the Inbox, and its word has room (B183)", async ({
  page,
}) => {
  await openInbox(page);
  const word = (part: string) => row(page, part).first().locator(".ip-word");
  const looks = (part: string) =>
    word(part).evaluate((e) => {
      return {
        color: getComputedStyle(e).color,
        // Its title begins where the others do only while the word fits its place.
        title: Math.round(
          e.closest(".ip-row")?.querySelector(".ip-main")?.getBoundingClientRect().left ?? 0,
        ),
      };
    });
  await expect(word("Which filter")).toHaveText("Decision");
  const [decision, review, permission] = [
    await looks("Which filter"),
    await looks("Speed control"),
    await looks("Fixer wants to install"),
  ];
  expect.soft(decision.color, "Decision").toBe("rgb(138, 75, 0)");
  expect.soft(review.color, "Review").toBe("rgb(31, 79, 143)");
  expect.soft(permission.title, "Permission").toBe(decision.title);
});

test("Docs says the status of what a note is about by its name (B183)", async ({ page }) => {
  const d = await desk();
  const knob = d.issue("Smooth the knob", { stage: "Doing" });
  const source = d.p.history.at(-1)?.revision ?? 1;
  d.act(
    {
      type: "document",
      fields: { kind: "Decision", title: "A metal knob", body: "It lasts.", source },
    },
    -5,
  );
  expect(d.item(knob).stage).toBe("Doing");
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("A metal knob");
  await page.keyboard.press("Enter");
  const about = view(page).locator("details", { hasText: "About a change" }).first();
  await about.locator("summary").click();
  await expect(about).toContainText("In progress");
  await expect(about).not.toContainText("Doing");
});
