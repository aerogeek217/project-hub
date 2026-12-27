import { expect, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { find, goTo, issue, strip } from "./fixtures/nav";

const dir = process.env.TOPS ?? "test-results";
const on = (item: string, body: string, more = {}) => ({
  action: { type: "start", item, body, ...more },
});
for (const [width, height] of [
  [390, 844],
  [1000, 800],
  [1440, 900],
  [1800, 1000],
] as const)
  test(`read ${width}`, async ({ page }) => {
    const hub = await openHub(page, {
      size: { width, height },
      before: (hub) => {
        hub.grants = [{ name: "Builder" }, { name: "Nav" }];
        hub.issue("Rear cover");
        hub.agent(
          "Nav",
          "discuss",
          on(
            "RA-1",
            "I moved the hinge down by two millimeters, @Owner. The cover closes now without a gap, also when it's cold.",
          ),
        );
        hub.issue("Front cover");
        hub.agent(
          "Nav",
          "discuss",
          on("RA-2", "@Owner should the front be black or grey?", {
            kind: "question",
            subject: "Color of the front",
          }),
        );
      },
    });
    await goTo(page, "Inbox");
    await expect(rows(page)).toHaveCount(2, { timeout: 15_000 });
    await openRow(page, /hinge/);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/r${width}-inbox-page.png` });
    await strip(pane(page)).screenshot({ path: `${dir}/r${width}-inbox-message.png` });
    if (width > 900) {
      await pane(page).getByRole("button", { name: "Full width" }).click();
      await page.waitForTimeout(200);
      await strip(pane(page)).screenshot({ path: `${dir}/r${width}-full-message.png` });
      await pane(page).getByRole("button", { name: "Beside the list" }).click();
    }
    await goTo(page, "Agents");
    for (const [name, key] of [
      ["message", "RA-1"],
      ["question", "RA-2"],
    ] as const) {
      await find(page, key);
      await page.waitForTimeout(300);
      await strip(issue(page)).screenshot({ path: `${dir}/r${width}-panel-${name}.png` });
      await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    }
    await find(page, "RA-1");
    await strip(issue(page)).getByRole("button", { name: "Mark as read", exact: true }).click();
    await page.waitForTimeout(1500);
    await strip(issue(page)).screenshot({ path: `${dir}/r${width}-panel-after.png` });
    hub.close();
  });
