import { expect, test } from "@playwright/test";
import type { FindReply, FindRequest } from "../packages/contracts/find";
import { openHub } from "./fixtures/hub-page";
import { issue, ready } from "./fixtures/nav";

/** Search with Ctrl K in descriptions, decisions and messages, with a stubbed desktop (PH-107). */
for (const width of [1280, 390])
  test(`words from a description find the issue, under the other results, at ${width} pixels`, async ({
    page,
  }) => {
    const asked: FindRequest[] = [];
    let reply: FindReply = { hits: [] };
    let ids: string[] = [];
    let project = "";
    const hub = await openHub(page, {
      size: { width, height: 800 },
      also: {
        find(input: unknown) {
          asked.push(input as FindRequest);
          return reply;
        },
      },
      before: (hub) => {
        hub.grants = [];
        project = hub.id;
        ids = [hub.issue("Filter sweep"), hub.issue("Paint the case")];
      },
    });
    await ready(page);
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", { name: /^Search projects/ });
    const list = page.getByRole("listbox", { name: "Results" });
    const [sweep = "", paint = ""] = ids;
    const date = "2026-12-24T09:00:00.000Z";
    reply = {
      hits: [
        { project, at: { item: paint }, line: "Use the green of the old filter knob.", date },
        // The window has this one by its title already.
        { project, at: { item: sweep }, line: "The filter jumps.", date },
        { project, at: { item: sweep }, title: "Which filter should it be?", line: "RC", date },
      ],
    };
    await box.fill("fi");
    await expect(list.getByRole("option").first()).toBeVisible();
    expect(asked).toEqual([]);
    await box.fill("filter");
    const found = list.getByRole("option", { name: /green of the old filter/ });
    await expect(found).toContainText("Paint the case");
    await expect(found).toContainText("Radio, To do, December 24");
    await expect(list.locator(".palette-group")).toHaveText(
      "In descriptions, decisions and messages",
    );
    // It is once in the list, and stands before what was found in texts.
    await expect(list.getByRole("option", { name: /Filter sweep/ })).toHaveCount(1);
    await expect(list.getByRole("option").first()).toContainText("Filter sweep");
    expect(asked).toEqual([{ words: "filter", agentWork: false }]);
    await page.screenshot({ path: `test-results/owner-search-${width}.png` });
    const wide = await list.evaluate((l) => l.scrollWidth - l.clientWidth);
    expect(wide).toBeLessThanOrEqual(0);
    reply = { hits: [{ project, at: { item: paint }, line: "The green one.", date }], some: true };
    await box.fill("green moon");
    await expect(list.locator(".palette-group")).toHaveText("Texts with some of these words");
    await box.press("Enter");
    await expect(issue(page)).toContainText("Paint the case");
    hub.close();
  });
