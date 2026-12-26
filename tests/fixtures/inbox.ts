import { expect, type Page } from "@playwright/test";
import { details, view } from "./nav";

/* What a test finds on the Inbox (W22). */

/** Every row, those of a group's entries with it. A folded one is in the page but not visible. */
export const rows = (page: Page) => view(page).locator(".ip-list .inbox-row");
/** A row by a part of what it says. */
export const row = (page: Page, text: string | RegExp) => rows(page).filter({ hasText: text });
/** How many wait, as the head of the list says it. */
export const waits = (page: Page) => view(page).locator(".ip-title").getByRole("status");
/** The filter by kind, which names the kinds there are. */
export const kinds = (page: Page) => view(page).getByRole("combobox", { name: "Kind" });
/** What is open, and the bar with the answer: under it, or at the top of an issue (B181). */
export const pane = (page: Page) => view(page).getByRole("complementary", { name: "Details" });
export const title = (page: Page) => pane(page).locator("h2").first();
export const bar = (page: Page) => pane(page).locator(".ip-foot, .sheet-strip");
/** Opens a row and waits until it shows, beside the list or in its place on a narrow page. */
export async function openRow(page: Page, text: string | RegExp) {
  const one = row(page, text).first();
  await one.click();
  await expect(
    row(page, text)
      .and(page.locator('[aria-current="true"]'))
      .or(pane(page).getByRole("button", { name: "Back to the list" })),
  ).toBeVisible();
  return pane(page);
}
/** What the owner doesn't need for the answer, in a fold or behind Details of an issue. */
export const folded = (page: Page) => pane(page).locator(".ip-more");
export async function moreAbout(page: Page) {
  const fold = folded(page);
  if (await pane(page).locator(".sheet").count()) {
    await details(pane(page));
    return fold;
  }
  if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open)))
    await fold.locator("summary").first().click();
  return fold;
}
/** Opens one of the two folds at the end of the list. */
async function unfold(page: Page, says: RegExp) {
  const fold = view(page).locator(".ip-rows > details").filter({ hasText: says });
  if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open)))
    await fold.locator("summary").first().click();
  return fold;
}
/** Shows the rows of agents that check each other's work, which are only worth a look. */
export const worthALook = (page: Page) => unfold(page, /^Worth a look/);
/** Shows what agents reported or suggested that nobody has put to the owner yet (B129). */
export const notSorted = (page: Page) => unfold(page, /^\d+ (bug|idea)s? /);
