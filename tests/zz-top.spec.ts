import { expect, type Page, test } from "@playwright/test";
import { openRow, pane } from "./fixtures/inbox";
import { openInbox } from "./fixtures/inbox-page";
import { find, goTo, issue, strip } from "./fixtures/nav";

const dir = process.env.TOPS ?? "test-results";
const shot = async (page: Page, scope: ReturnType<typeof issue>, name: string) => {
  await page.waitForTimeout(250);
  await strip(scope).screenshot({ path: `${dir}/${name}.png` });
};
for (const [width, height] of [
  [390, 844],
  [1000, 800],
  [1440, 900],
] as const)
  test(`tops ${width}`, async ({ page }) => {
    test.setTimeout(120_000);
    const hub = await openInbox(page, {
      every: false,
      kinds: true,
      size: { width, height },
      before(hub) {
        const { issues, synth: w } = hub;
        if (!issues) throw Error("none");
        void w;
      },
    });
    const at = hub.issues;
    if (!at) throw Error("none");
    const { discussions } = hub as never as { discussions: unknown };
    void discussions;
    const free = hub.synth.issue("Rear cover of the station", { priority: "High" });
    const doing = hub.synth.issue("Order the screws");
    hub.synth.act(
      { type: "claim", id: doing, worker: { kind: "Human", name: "Owner" } } as never,
      -3,
    );
    hub.changed();
    const titles: Record<string, string> = { [free]: "WS-11", [doing]: "WS-12" };
    const key = (id: string) => titles[id] ?? "";
    await goTo(page, "Agents");
    await page.waitForTimeout(2500);
    for (const [name, k] of [
      ["todo", key(free)],
      ["mine", key(doing)],
      ["blocked", at.todo.key],
      ["work", at.work.key],
      ["check", at.check.key],
      ["other", at.other.key],
      ["done", at.done.key],
      ["bug", at.bug.key],
      ["idea", at.idea.key],
    ] as const) {
      await find(page, k);
      await expect(strip(issue(page))).toBeVisible();
      await shot(page, issue(page), `${width}-${name}`);
      if (width > 900 && ["check", "mine", "todo"].includes(name)) {
        await issue(page).getByRole("button", { name: "Full width" }).click();
        await shot(page, issue(page), `${width}-${name}-full`);
        await issue(page).getByRole("button", { name: "Beside the page" }).click();
      }
      await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    }
    await goTo(page, "Inbox");
    await openRow(page, at.check.title);
    await shot(page, pane(page), `${width}-inbox-check`);
  });
