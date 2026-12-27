import { expect, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { goTo, strip } from "./fixtures/nav";

test.use({ deviceScaleFactor: 2 });
const dir = process.env.TOPS ?? "test-results";
test("picture for the owner", async ({ page }) => {
  const hub = await openHub(page, {
    size: { width: 1280, height: 760 },
    before: (hub) => {
      hub.grants = [{ name: "Builder" }, { name: "Nav" }];
      hub.issue("Rear cover of the weather station");
      const body =
        "I moved the hinge down by two millimeters, @Owner. The cover closes now without a gap, also when it's cold.";
      hub.agent("Nav", "discuss", { action: { type: "start", item: "RA-1", body } });
      hub.issue("Front cover");
      const asks = "@Owner should the front be black or grey?";
      hub.agent("Nav", "discuss", { action: { type: "start", item: "RA-2", body: asks } });
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, { timeout: 15_000 });
  await openRow(page, /hinge/);
  await strip(pane(page)).getByRole("button", { name: "Move", exact: true }).click();
  await page.mouse.move(5, 740);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${dir}/message.png` });
  hub.close();
});
