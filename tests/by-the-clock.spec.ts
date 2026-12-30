import { expect, type Page, test } from "@playwright/test";
import { coordinatorDesk, meanwhile, openShop } from "./fixtures/coordinator-page";
import { expectNeedYou, goTo, openPart, openProject, says, view } from "./fixtures/nav";

/*
 * What changes without a write: whom finished work waits for goes by when Hub last heard from an
 * agent, and a work session ends by the clock (B138, B141, W21). Hub asks who is there every
 * second, and the window looks at the moment something is over.
 */
const quiet = "Planner hasn't been heard from since 7:00 AM";
const rows = (page: Page) => view(page).locator(".ip-list .inbox-row");
const pane = (page: Page) => view(page).locator(".inbox-detail");
const is = (page: Page) => says(pane(page));
const approve = (page: Page) =>
  pane(page).getByRole("button", { name: "Approve and close", exact: true });
/** Where the pointer stands still on it, and that it is still there. */
async function restOn(page: Page, name: string) {
  const row = rows(page).filter({ hasText: name });
  await row.hover();
  const was = (await row.boundingBox())?.y ?? -1;
  return async () => {
    const now = (await row.boundingBox())?.y ?? -2;
    expect(Math.abs(now - was), `${name} moved from ${was} to ${now}`).toBeLessThanOrEqual(1);
  };
}

test("a check that goes to the owner and back while it is open stays, says so and can be answered", async ({
  page,
}) => {
  const d = await coordinatorDesk();
  d.who({ Planner: true, Scout: true });
  const { ids } = d.checkout();
  d.act({ type: "level", level: "delegated", coordinator: "Planner" }, -200);
  const [first = "", second = ""] = ids;
  d.send(first, "Builder", -30);
  d.send(second, "Builder", -20);
  await openShop(page, d);
  await view(page)
    .getByText(/^Worth a look/)
    .click();
  const row = rows(page).filter({ hasText: "Shorten the address form" });
  await expect(row).toContainText("Waiting for Planner to review it");
  await row.click();
  await expect(is(page)).toHaveText(
    "Planner will review what Builder finished, so there's nothing for you to do.",
  );
  const stays = await restOn(page, "Shorten the address form");

  // Four hours without a word are over, and nobody wrote anything.
  d.who({ Planner: false, Scout: true });
  await page.clock.runFor(1200);
  await expect(is(page)).toHaveText("Builder finished this, and you have to review it.");
  await expect(pane(page)).toContainText(`It comes to you because ${quiet}.`);
  await expect(row).toContainText(quiet);
  await expect(row).toHaveAttribute("aria-current", "true");
  await stays();
  // The keys go on from there too.
  await expect(row).toBeFocused();
  await expect(approve(page)).toBeEnabled();
  await expect(approve(page)).not.toHaveAttribute("aria-disabled", "true");

  // Hub hears from Planner again, which only reads.
  d.who({ Planner: true, Scout: true });
  await page.clock.runFor(1200);
  await expect(is(page)).toHaveText(
    "Planner will review what Builder finished, so there's nothing for you to do.",
  );
  await expect(row).toContainText("Waiting for Planner to review it");
  await expect(row).toHaveAttribute("aria-current", "true");
  await stays();

  // What was finished is still the same, so the answer counts. It wouldn't for another version.
  await meanwhile(page, () => d.send(first, "Builder", -1));
  await expect(pane(page)).toContainText("Show it");
  await expect(approve(page)).toHaveAttribute("aria-disabled", "true");
  await pane(page).getByRole("button", { name: "Show it" }).click();
  // Read anew, it is Planner's to check.
  await pane(page).getByRole("button", { name: "Review it myself" }).click();
  await approve(page).click();
  await page.clock.runFor(10_000);
  expect(d.stage(first)).toBe("Done");
  expect(d.stage(second)).toBe("Review");
});

test("what the owner opened under Worth a look stays, also when they were elsewhere (B211)", async ({
  page,
}) => {
  const d = await coordinatorDesk();
  d.who({ Planner: true });
  const { ids } = d.checkout();
  d.act({ type: "level", level: "delegated", coordinator: "Planner" }, -200);
  d.send(ids[0] ?? "", "Builder", -30);
  await openShop(page, d);
  await view(page)
    .getByText(/^Worth a look/)
    .click();
  await rows(page).filter({ hasText: "Shorten the address form" }).click();
  await expect(is(page)).toContainText("Planner will review what Builder finished");
  await goTo(page, "Issues");
  d.who({ Planner: false });
  await goTo(page, "Inbox");
  await page.clock.runFor(1200);
  await expect(is(page)).toHaveText("Builder finished this, and you have to review it.");
  // The coordinator has it again, and nothing else waits.
  d.who({ Planner: true });
  await page.clock.runFor(1200);
  await expect(is(page)).toContainText("Planner will review what Builder finished");
  await expect(pane(page)).toContainText("Shorten the address form");
});

/** A session in which Planner finished one of two, that is over in half a minute. */
async function ending() {
  const d = await coordinatorDesk();
  d.who({ Planner: true });
  const { redesign, ids } = d.checkout();
  d.leave([redesign], -119.5, 120);
  d.finish(ids[0] ?? "", "Builder", -60);
  d.send(ids[1] ?? "", "Builder", -5);
  return d;
}

test("a work session that ends while the owner reads it stays, and says that it ended", async ({
  page,
}) => {
  const d = await ending();
  await openShop(page, d);
  await openProject(page);
  await openPart(page, "Work sessions");
  const session = view(page).locator(".project-session");
  await expect(session.getByRole("timer")).toBeVisible();
  const row = session.getByRole("button", { name: /Keep the cart|Show the total sooner/ }).first();
  await row.hover();
  const was = (await row.boundingBox())?.y ?? -1;
  await page.clock.runFor(31_000);
  await expect(session.locator(".session-phase")).toHaveText(
    "Ended at 12:00 PM. Press Show new changes to see how it went.",
  );
  await expect(session.getByRole("button", { name: "Pause" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(Math.abs(((await row.boundingBox())?.y ?? -2) - was)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "test-results/clock-session.png" });
  await view(page).getByRole("button", { name: "Show new changes" }).click();
  await expect(session.getByRole("heading", { level: 2 })).toHaveText("Last work session");
  await expect(session).toContainText("Planner finished 1 issue, and 1 thing waits for you.");
});

test("a work session that ends shows what came of it at once when nobody reads the page", async ({
  page,
}) => {
  const d = await ending();
  await openShop(page, d);
  await openProject(page);
  await openPart(page, "Work sessions");
  const session = view(page).locator(".project-session");
  await expect(session.getByRole("timer")).toBeVisible();
  await page.mouse.move(640, 5);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.clock.runFor(31_000);
  await expect(session.getByRole("heading", { level: 2 })).toHaveText("Last work session");
});

test("what comes to the owner as a session ends is in the Inbox that moment, above what they are on", async ({
  page,
}) => {
  const d = await ending();
  await openShop(page, d);
  await expectNeedYou(page, 0);
  await view(page)
    .getByText(/^Worth a look/)
    .click();
  const row = rows(page).filter({ hasText: "Show the total sooner" });
  await expect(row).toContainText("Waiting for Planner to review it");
  const stays = await restOn(page, "Show the total sooner");
  const line = view(page).getByRole("region", { name: "Work session in Synth" });
  await expect(line).toHaveCount(0);
  await page.clock.runFor(31_000);
  await expect(line).toContainText("Planner finished 1 issue, and 1 thing waits for you.");
  await expectNeedYou(page, 1);
  await stays();
  await page.screenshot({ path: "test-results/clock-inbox.png" });
});
