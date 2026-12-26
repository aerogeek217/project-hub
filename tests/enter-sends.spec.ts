import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import {
  openTopic,
  pick,
  reply,
  replyText,
  said,
  showWhose,
  start,
  topic,
} from "./fixtures/messages";
import { allSaid, goTo, issue, issueRow, view } from "./fixtures/nav";

/* Enter sends a message, and Shift+Enter starts a new line in it (B169). */
const write = async (page: Page, first: string, then: string) => {
  await page.keyboard.type(first);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type(then);
};

test("Enter sends a reply, and Shift+Enter starts a new line (B169)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
  await openTopic(page, /Which bus/);
  const box = replyText(page);
  await box.click();
  // Nothing typed is no message, and says nothing.
  await box.press("Enter");
  await page.keyboard.type("  ");
  await box.press("Enter");
  await expect(reply(page).getByRole("alert")).toHaveCount(0);
  await box.fill("");
  await write(page, "CAN.", "The other one is too slow.");
  await expect(box).toHaveValue("CAN.\nThe other one is too slow.");
  // This Enter picks a word that the keyboard offers.
  await box.evaluate((e) =>
    e.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    ),
  );
  await expect(said(page, 2)).toHaveCount(0);
  await box.press("Enter");
  await expect.poll(() => said(page, 2).innerText()).toContain("CAN.\nThe other one is too slow.");
  await expect(topic(page).getByRole("listitem", { name: /^Message/ })).toHaveCount(2);
  // They can go on at once.
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await page.keyboard.type("And one more.");
  await page.keyboard.press("Enter");
  await expect(said(page, 3)).toContainText("And one more.");
  hub.close();
});

test("Enter sends a new topic once it has its title (B169)", async ({ page }) => {
  const hub = await openHub(page);
  await goTo(page, "Messages");
  await view(page).getByRole("button", { name: "New topic", exact: true }).click();
  const form = view(page).getByRole("form", { name: "New topic" });
  await form.getByLabel("Message").click();
  await write(page, "One thing", "and another");
  await page.keyboard.press("Enter");
  await expect(form.getByLabel("Title")).toBeFocused();
  await page.keyboard.type("Two things");
  await form.getByLabel("Message").press("Enter");
  await showWhose(page, "All topics");
  await expect(topic(page).getByRole("heading", { level: 2 })).toHaveText("Two things");
  await expect(said(page, 1)).toContainText("and another");
  hub.close();
});

test("Enter answers from the Inbox, and is a new line in a reason (B169)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "CAN?", { to: { kind: "Owner" } }));
  await goTo(page, "Inbox");
  await view(page)
    .getByRole("button", { name: /Which bus/ })
    .first()
    .click();
  await view(page).getByLabel("Reply to App").click();
  await page.keyboard.type("Yes.");
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("status").getByText("You replied to App.")).toBeVisible();
  await openTopic(page, /Which bus/);
  await expect(said(page, 2)).toContainText("Yes.");
  await pick(page, "Close with an answer…");
  const why = topic(page).getByRole("textbox").first();
  await why.click();
  await write(page, "One", "two");
  await why.press("Enter");
  await expect(why).toHaveValue("One\ntwo\n");
  hub.close();
});

test("Enter sends what the owner writes on an issue, and their answer there (B169, B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.issue("Rear cover");
      const to = { kind: "Owner" };
      const action = { type: "start", item: "RA-1", kind: "question", body: "Blue or green?", to };
      hub.agent("App", "discuss", { action });
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  // The box is there without anything to open first (B181).
  const talk = issue(page).getByRole("region", { name: "Conversation" });
  const box = talk.getByRole("textbox", { name: "Your message" });
  await allSaid(issue(page));
  await box.click();
  await write(page, "The hinge is in.", "Go on.");
  await page.keyboard.press("Enter");
  const said = talk.getByRole("listitem").filter({ hasText: "The hinge is in." }).last();
  // Each line stands on its own, as it was typed.
  await expect.poll(() => said.innerText()).toContain("The hinge is in.\nGo on.");
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await talk.getByRole("button", { name: /^Answer: / }).click();
  await page.keyboard.type("Blue.");
  await page.keyboard.press("Enter");
  await expect(talk.getByRole("textbox", { name: "Your answer" })).toHaveCount(0);
  await expect(talk).toContainText("Answered");
  hub.close();
});
