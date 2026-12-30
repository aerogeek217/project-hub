import { expect, type Locator, type Page, test } from "@playwright/test";
import { coordinatorDesk as desk, meanwhile, openShop as open } from "./fixtures/coordinator-page";
import { openRow, pane } from "./fixtures/inbox";
import { find, goTo, issue, issuesView, openProject, view } from "./fixtures/nav";

/* A reviewer advises the owner against approving some work (B216, PH-80), on screen. A stubbed
   desktop answers by the rules every write follows, on a synthetic project. */
type Desk = Awaited<ReturnType<typeof desk>>;
type Act = Parameters<Desk["act"]>[0];
const reason = "Two of the tests fail.";
const asked = "Scout advises against approving this. Approve it anyway?";
const question = (page: Page) => page.getByRole("alertdialog");
const said = (page: Page | Locator, name = "Scout advises against approving this") =>
  page.getByRole("region", { name });
/** The work of Builder that Scout looked at and handed to the owner. */
function looked(d: Desk, title: string, minutes: number, more: object = { against: reason }) {
  const id = d.issue(title);
  const request = d.send(id, "Builder", minutes);
  d.act({ type: "answer", id, request, outcome: "approved", ...more } as Act, minutes + 5, "Scout");
  return id;
}
async function shop() {
  const d = await desk();
  d.who({ Scout: true, Planner: true });
  d.act({ type: "level", level: "delegated" }, -290);
  return d;
}

test("the Inbox says it above the worker's text, and asks once more (PH-80)", async ({ page }) => {
  const d = await shop();
  const id = looked(d, "Shorten the form", -60, { against: reason, note: "The rest is fine." });
  const plain = looked(d, "Show the total", -50, { note: "Tried it." });
  await open(page, d);
  await goTo(page, "Inbox");
  await openRow(page, "Shorten the form");
  const box = said(pane(page));
  await expect(box).toContainText(reason);
  const above = await box.evaluate((one) => {
    const text = one.parentElement?.querySelector(".ip-lead, .req-text:not([data-against] *)");
    return !!text && !!(one.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(above).toBe(true);
  const approve = pane(page).getByRole("button", { name: "Approve and close", exact: true });
  await approve.click();
  await expect(question(page)).toContainText(asked);
  await expect(question(page)).toContainText(reason);
  // The focus is on what changes nothing, and Escape says the same.
  await expect(question(page).getByRole("button", { name: "Don't approve" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(approve).toBeFocused();
  expect(d.sent).toEqual([]);
  await approve.click();
  await question(page).getByRole("button", { name: "Approve anyway" }).click();
  await page.clock.runFor(6000);
  expect(d.stage(id)).toBe("Done");

  // Without advice it is as it always was.
  await openRow(page, "Show the total");
  await expect(page.locator("[data-against]")).toHaveCount(0);
  await approve.click();
  await expect(question(page)).toHaveCount(0);
  await page.clock.runFor(6000);
  expect(d.stage(plain)).toBe("Done");
});

test("the page of an issue says it too, until something newer is handed in (PH-80)", async ({
  page,
}) => {
  const d = await shop();
  const id = looked(d, "Shorten the form", -60);
  await open(page, d);
  await openProject(page);
  await find(page, "Shorten the form");
  await expect(said(issue(page))).toContainText(reason);
  await issue(page).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect(question(page)).toContainText(asked);
  await question(page).getByRole("button", { name: "Don't approve" }).click();
  expect(d.stage(id)).toBe("Review");
  await meanwhile(page, () => {
    d.act({ type: "return", id, note: "Fix the tests" } as Act, 1);
    d.send(id, "Builder", 2);
  });
  await expect(page.locator("[data-against]")).toHaveCount(0);
});

test("several at once ask the same before they are marked as done (PH-80)", async ({ page }) => {
  const d = await shop();
  const form = d.issue("Checkout", { kind: "Epic" });
  const id = looked(d, "Shorten the form", -60);
  d.act({ type: "return", id, note: "Later" } as Act, -20);
  d.edit(id, { parent: form, stage: "To do" }, -19);
  d.issue("Show the total", { parent: form });
  await open(page, d);
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
  await view(page).getByRole("button", { name: "Checkout", exact: true }).first().click();
  for (const box of await view(page)
    .getByRole("checkbox", { name: /^Select / })
    .all())
    await box.check();
  const menu = view(page)
    .getByRole("region", { name: "Selected issues" })
    .getByRole("button", { name: "Status" });
  await menu.click();
  await menu.locator("xpath=..").getByRole("button", { name: "Mark as done" }).click();
  await expect(question(page)).toContainText("reviewers advise against approving 1 of them");
  await expect(question(page)).toContainText(`Scout says “${reason}”`);
  await page.screenshot({ path: "test-results-scratch/advice-several.png" });
  await question(page).getByRole("button", { name: "Keep open" }).click();
  expect(d.stage(id)).toBe("To do");
});
