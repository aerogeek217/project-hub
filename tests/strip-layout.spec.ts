import { expect, type Locator, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { goTo, issue, issueRow, strip } from "./fixtures/nav";

/*
 * The line at the top of an issue: the words on the left and the buttons together on the right, at
 * every width (B184, W30).
 */
const soon = { timeout: 15_000 };
const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });
async function box(of: Locator) {
  const is = await of.boundingBox();
  if (!is) throw Error("Not shown");
  return { ...is, right: is.x + is.width, bottom: is.y + is.height, middle: is.y + is.height / 2 };
}
/** How far the words and the buttons are from the edges at most. */
const margin = 30;
/**
 * The words begin at the left edge, and the buttons end at the right one, side by side. Where the
 * issue is narrow they are one above the other, each at that edge.
 */
async function tidy(top: Locator, names: string[]) {
  const all = await box(top);
  const small = all.width < 560;
  const status = await box(top.locator(".sheet-status"));
  const words = await box(top.locator(".sheet-says"));
  expect(status.x - all.x).toBeLessThan(margin);
  if (words.y >= status.bottom) expect(words.x - all.x).toBeLessThan(margin);
  const buttons = [];
  for (const name of names) buttons.push(await box(button(top, name)));
  const last = buttons.at(-1);
  expect(all.right - (last?.right ?? 0)).toBeLessThan(margin);
  for (const [i, one] of buttons.entries()) {
    const next = buttons[i + 1];
    if (!next) continue;
    if (small) {
      expect(Math.abs(one.right - next.right)).toBeLessThan(1);
      expect(Math.abs(one.y - next.bottom)).toBeLessThan(24);
      continue;
    }
    expect(Math.abs(one.middle - next.middle)).toBeLessThan(2);
    expect(next.x - one.right).toBeGreaterThanOrEqual(4);
    expect(next.x - one.right).toBeLessThan(16);
  }
  // Nothing is over the words.
  for (const one of buttons)
    expect(one.x >= words.right || one.y >= words.bottom || one.bottom <= words.y).toBe(true);
}
const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
];
const act = (
  hub: Awaited<ReturnType<typeof openHub>>,
  name: string,
  operation: string,
  id: string,
  more: object = {},
) =>
  hub.agent(name, operation, { id, expectedRevision: hub.list().projects[0]?.revision, ...more });

for (const size of sizes)
  test(`the words are on the left and the buttons on the right at ${size.width} (B184, B189)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = [{ name: "Builder" }, { name: "Nav" }];
        hub.issue("Rear cover");
        const action = { type: "start", item: "RA-1", body: "The hinge squeaks, @Owner." };
        hub.agent("Nav", "discuss", { action });
        hub.issue("Front cover");
        const waits = hub.issue("Print the lid");
        act(hub, "Builder", "claim", waits);
        const wait = { for: "The endurance run", wake: "owner" };
        act(hub, "Builder", "release", waits, { note: "It runs", wait });
      },
    });
    await expect(rows(page)).toHaveCount(2, soon);
    await openRow(page, /hinge squeaks/);
    await tidy(strip(pane(page)), ["Mark as read", "Move"]);
    await goTo(page, "Issues");
    await issueRow(page, "Front cover").click();
    await tidy(strip(issue(page)), ["Move"]);
    await button(strip(issue(page)), "Move").click();
    await button(strip(issue(page)), "Start it myself").click();
    await expect(button(strip(issue(page)), "Stop work")).toBeVisible(soon);
    await tidy(strip(issue(page)), ["Move"]);
    if (size.width > 1000) {
      await button(issue(page), "Full width").click();
      await tidy(strip(issue(page)), ["Stop work", "Move"]);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    hub.close();
  });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
