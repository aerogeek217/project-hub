import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { start } from "./fixtures/messages";
import { choose, goTo, howAgentsWork, issue, issuesView, newTask, view } from "./fixtures/nav";

/* The line between a list and what is open beside it (B167, W21), on a synthetic catalog. */
const line = (page: Page) => page.getByRole("separator", { name: "Width of the list" });
const edge = (page: Page) => page.getByRole("separator", { name: "Width of the panel" });
const list = (page: Page) => view(page).locator(".ip-list");
const wide = async (page: Page, what = list(page)) =>
  Math.round((await what.boundingBox())?.width ?? 0);
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function drag(page: Page, which: ReturnType<typeof line>, by: number, more = 0) {
  const box = await which.boundingBox();
  if (!box) throw Error("No line");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by / 2, y + 30);
  await page.mouse.move(x + by + more, y + 60);
  if (more) await page.mouse.move(x + by, y + 60);
  await page.mouse.up();
}
const opening = {
  before: (hub: Awaited<ReturnType<typeof openHub>>) => {
    for (const subject of ["Which bus?", "Which map?"])
      hub.agent("App", "discuss", start(subject, "CAN or ARINC?", { to: { kind: "Owner" } }));
  },
};

test("the owner drags the line between the list and what is open, and it stays there (B167, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, opening);
  await goTo(page, "Messages");
  await expect(line(page)).toBeVisible();
  expect(await wide(page)).toBe(380);
  await drag(page, line(page), 140);
  expect(await wide(page)).toBe(520);
  await expect(line(page)).toHaveAttribute("aria-valuetext", "520 pixels");
  // The same on every page with a list, so that the line doesn't jump about, and after a reload.
  await goTo(page, "Inbox");
  expect(await wide(page)).toBe(520);
  await goTo(page, "Agents");
  expect(await wide(page)).toBe(520);
  await howAgentsWork(page);
  expect(await wide(page)).toBe(520);
  await page.reload();
  await goTo(page, "Messages");
  await expect.poll(() => wide(page)).toBe(520);
  // A click on it moves nothing, and a double-click gives the usual width back.
  await line(page).click();
  expect(await wide(page)).toBe(520);
  await line(page).dblclick();
  expect(await wide(page)).toBe(380);
  await page.reload();
  await goTo(page, "Messages");
  await expect.poll(() => wide(page)).toBe(380);
  hub.close();
});

test("both sides keep room, and the line comes back with the pointer at once (B167)", async ({
  page,
}) => {
  const hub = await openHub(page, opening);
  await goTo(page, "Messages");
  await drag(page, line(page), -600);
  expect(await wide(page)).toBe(260);
  await drag(page, line(page), 2000);
  const most = 1280 - 208 - 370;
  expect(await wide(page)).toBe(most);
  // Past the end and back by the same way: it goes with the pointer, not only once all of it is undone.
  await drag(page, line(page), -100, 700);
  expect(await wide(page)).toBe(most - 100);
  await drag(page, line(page), 2000);
  await page.setViewportSize({ width: 1000, height: 800 });
  expect(await wide(page)).toBe(1000 - 208 - 370);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  // What there was no room for in a smaller window counts again in a larger one.
  await page.setViewportSize({ width: 1280, height: 900 });
  expect(await wide(page)).toBe(most);
  // One at a time on a narrow page, where there is no line.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(line(page)).toHaveCount(0);
  expect(await wide(page)).toBeGreaterThan(380);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  hub.close();
});

test("the line works from the keyboard, and its keys do nothing else (B167)", async ({ page }) => {
  const hub = await openHub(page, opening);
  await goTo(page, "Messages");
  const open = view(page).getByRole("complementary").getByRole("heading", { level: 2 });
  const was = await open.textContent();
  await line(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await wide(page)).toBe(428);
  await page.keyboard.press("ArrowLeft");
  expect(await wide(page)).toBe(404);
  await page.keyboard.press("Enter");
  expect(await wide(page)).toBe(380);
  await expect(open).toHaveText(was ?? "");
  await expect(line(page)).toBeFocused();
  hub.close();
});

test("the issue panel has the same line at its left, beside a list and over a page (B167, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, opening);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await choose(page, "Radio");
  await newTask(page);
  const width = () => wide(page, issue(page));
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await width()).toBe(580);
  await issue(page).getByLabel("Title", { exact: true }).fill("Wire the jack");
  await drag(page, edge(page), -60);
  expect(await width()).toBe(640);
  await expect(issue(page).getByLabel("Title", { exact: true })).toHaveValue("Wire the jack");
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  const beside = await view(page).boundingBox();
  const panel = await issue(page).boundingBox();
  expect((beside?.x ?? 0) + (beside?.width ?? 0)).toBeLessThanOrEqual((panel?.x ?? 0) + 1);
  // It stands as wide where it lies over the page.
  await page.setViewportSize({ width: 1100, height: 800 });
  expect(await width()).toBe(1100 - 208 - 420);
  await page.setViewportSize({ width: 1440, height: 900 });
  await edge(page).dblclick();
  expect(await width()).toBe(580);
  // Beside the page it never takes the room that the titles in the backlog need.
  await page.setViewportSize({ width: 1280, height: 900 });
  await drag(page, edge(page), -900);
  expect(await width()).toBe(1280 - 208 - 532);
  await edge(page).dblclick();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(edge(page)).toBeHidden();
  expect(await width()).toBe(390);
  hub.close();
});

test("a panel that closes in the middle of a drag leaves nothing behind (B167)", async ({
  page,
}) => {
  const hub = await openHub(page, opening);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await choose(page, "Radio");
  const cursor = () => page.evaluate(() => getComputedStyle(document.body).cursor);
  await newTask(page);
  const box = await edge(page).boundingBox();
  if (!box) throw Error("No line");
  await page.mouse.move(box.x + 4, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y + 300);
  expect(await cursor()).toBe("col-resize");
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  expect(await cursor()).toBe("auto");
  await page.mouse.up();
  // Broken off, so it's as wide as it was.
  await newTask(page);
  expect(await wide(page, issue(page))).toBe(540);
  hub.close();
});

test("the width lasts until Hub closes where nothing can be stored (B167)", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw Error("Full");
    };
  });
  const hub = await openHub(page, opening);
  await goTo(page, "Messages");
  await drag(page, line(page), 100);
  await goTo(page, "Inbox");
  expect(await wide(page)).toBe(480);
  hub.close();
});

test("no row of the list moves when a panel that was made wider opens (B167, W21)", async ({
  page,
}) => {
  test.slow();
  const hub = await openHub(page, opening);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await choose(page, "Radio");
  await newTask(page);
  await issue(page).getByLabel("Title", { exact: true }).fill("Wire the jack");
  await issue(page).getByRole("button", { name: "Save", exact: true }).click();
  const row = view(page).getByRole("row", { name: /Wire the jack/ });
  const at = async () => Math.round((await row.boundingBox())?.y ?? 0);
  for (const width of [1280, 1500, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const kept of [undefined, 540, 700, 1400]) {
      await page.evaluate(
        (panel) => localStorage.setItem("hub.widths.v1", JSON.stringify(panel ? { panel } : {})),
        kept,
      );
      await page.reload();
      await goTo(page, "Issues");
      await issuesView(page, "List");
      await expect(row).toBeVisible();
      const before = await at();
      await row.getByRole("button").first().click();
      await expect(issue(page)).toBeVisible();
      expect([width, kept, await at()]).toEqual([width, kept, before]);
      await page.keyboard.press("Escape");
      await expect(issue(page)).toHaveCount(0);
    }
  }
  hub.close();
});
