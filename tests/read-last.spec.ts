import { expect, type Locator, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane } from "./fixtures/inbox";
import { allSaid, find, goTo, issue, strip } from "./fixtures/nav";

/*
 * Whether a message that is opened comes into view and takes the focus, now that the focus itself
 * scrolls nothing (B184, PH-98): a last look.
 */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const on = (item: string, body: string) => ({ action: { type: "start", item, body } });
const reply = (discussion: string, body: string) => ({
  discussion,
  action: { type: "reply", to: null, body },
});
const waiting = (hub: Hub) => hub.waiting().map((w) => w.line);
const measured = "I measured the gap of the rear cover once more. ".repeat(90);
const button = (at: Locator) =>
  strip(at).getByRole("button", { name: "Mark as read", exact: true });

/** The line with who wrote it is there to be seen, and nothing stands on it. */
const begins = (message: Locator) =>
  message.evaluate((li) => {
    const { left, top, height } = (li.firstElementChild as Element).getBoundingClientRect();
    const hit = document.elementFromPoint(left + 8, top + height / 2);
    return !!hit && li.contains(hit);
  });
const focused = (message: Locator) => message.evaluate((li) => li === document.activeElement);

/** What is asked for is first, in the middle of a long topic, or long and unfolded. */
const setUp = (page: Page, size: { width: number; height: number }) =>
  openHub(page, {
    size,
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover", hub.id, { description: "How it goes on. ".repeat(40) });
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      const said = hub.agent("Nav", "discuss", reply(discussion as string, "It is the lower one."));
      for (let i = 0; i < 6; i++)
        hub.agent("Builder", "discuss", reply(discussion as string, `Look ${i}. ${measured}`));
      const link = `hub:discussion/${discussion}/${said.message.id}`;
      for (let i = 0; i < 6; i++)
        hub.agent("Builder", "discuss", on("RA-1", `Drilled hole ${i}. ${measured}`));
      hub.agent("Builder", "discuss", on("RA-1", `I looked at ${link} again, see there.`));
    },
  });

for (const [width, height] of [
  [390, 844],
  [1280, 800],
  [1800, 1000],
  [640, 450],
] as const) {
  const size = { width, height };
  const name = `${width}-${height}`;
  for (const full of [false, true]) {
    if (full && width < 900) continue;
    test(`the quote and a link lead to the message, ${name}${full ? ", full width" : ""} (B184, B181)`, async ({
      page,
    }) => {
      const hub = await setUp(page, size);
      await goTo(page, "Agents");
      await find(page, "RA-1");
      const at = issue(page);
      await expect(button(at)).toBeVisible(soon);
      if (full) await at.getByRole("button", { name: "Full width" }).click();
      const quoted = at.locator(".sheet-talk [data-entry]").filter({ hasText: "hinge squeaks" });
      await strip(at).locator(".sheet-quote button").click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/last-quote-${name}-${full}.png` });
      await expect.soft(quoted.first()).toBeInViewport({ ratio: 1 });
      expect.soft(await begins(quoted.first())).toBe(true);
      expect.soft(await focused(quoted.first())).toBe(true);
      // The link is at the end, and the message it names is folded away.
      await allSaid(at);
      const link = at.getByRole("button", { name: /^Message from Nav in/ }).last();
      await link.scrollIntoViewIfNeeded();
      await link.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/last-link-${name}-${full}.png` });
      const named = at.locator(".sheet-talk [data-entry]").filter({ hasText: "the lower one" });
      await expect.soft(named).toBeInViewport({ ratio: 1 });
      expect.soft(await begins(named)).toBe(true);
      expect.soft(await focused(named)).toBe(true);
      // Pressing the quote again from the end goes back to it.
      await at.locator(".sheet-talk [data-entry]").last().scrollIntoViewIfNeeded();
      await strip(at).locator(".sheet-quote button").click();
      await page.waitForTimeout(400);
      await expect.soft(quoted.first()).toBeInViewport({ ratio: 1 });
      expect.soft(await focused(quoted.first())).toBe(true);
      hub.close();
    });
  }

  test(`a link from below leads to the start of a long one that is unfolded, ${name} (B184)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = grants;
        hub.issue("Rear cover");
        const said = `The hinge squeaks, @Owner. ${measured}`;
        const { discussion } = hub.agent("Nav", "discuss", on("RA-1", said));
        for (let i = 0; i < 4; i++)
          hub.agent("Builder", "discuss", on("RA-1", `Drilled hole ${i}. ${measured}`));
        const link = `hub:discussion/${discussion}/${discussion}`;
        hub.agent("Builder", "discuss", on("RA-1", `I looked at ${link} again.`));
      },
    });
    await goTo(page, "Agents");
    await find(page, "RA-1");
    const at = issue(page);
    await expect(button(at)).toBeVisible(soon);
    await allSaid(at);
    const long = at.locator(".sheet-talk [data-entry]").filter({ hasText: "squeaks" }).first();
    await long.getByRole("button", { name: "Show all" }).click();
    await at
      .getByRole("button", { name: /^Message from Nav in/ })
      .last()
      .click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/last-long-${name}.png` });
    expect.soft(await focused(long)).toBe(true);
    expect.soft(await begins(long)).toBe(true);
    hub.close();
  });

  test(`the Inbox shows the message and leaves the focus, ${name} (B184, W21)`, async ({
    page,
  }) => {
    const hub = await setUp(page, size);
    await goTo(page, "Inbox");
    await openRow(page, /hinge squeaks/);
    const said = pane(page).locator(".sheet-talk [data-entry]").filter({ hasText: "squeaks" });
    await expect(said.first()).toBeVisible(soon);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/last-inbox-${name}.png` });
    await expect.soft(said.first()).toBeInViewport({ ratio: 1 });
    expect.soft(await begins(said.first())).toBe(true);
    expect.soft(await focused(said.first())).toBe(false);
    hub.close();
  });
}

test("one press in the Inbox clears a reopened question that was answered off an issue (B184, B148)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const command = {
        ...{ requestId: crypto.randomUUID(), projectId: hub.id, discussion: null },
        action: {
          ...{ type: "start", kind: "question", subject: "Which hinge?", body: "Brass?" },
          ...{ to: { kind: "Agent", name: "Nav" }, audience: "project" },
        },
      };
      hub.discuss({ type: "write", command });
      const discussion = command.requestId;
      const nav = (action: object) => hub.agent("Nav", "discuss", { discussion, action });
      nav({ type: "resolve", text: "Brass", rationale: "It doesn't rust", seen: 1 });
      const all = hub.discuss({ type: "read", projectId: hub.id });
      const resolution = all.ok ? all.discussions[0]?.at(-1)?.id : undefined;
      nav({ type: "reopen", resolution, reason: "It's out of stock." });
      nav({ type: "reply", to: null, body: "Steel, then.", answer: true });
    },
  });
  await goTo(page, "Inbox");
  expect(waiting(hub)).toEqual(["Steel, then."]);
  await openRow(page, /hinge/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/last-off-issue.png" });
  await pane(page)
    .getByRole("button", { name: /^(Mark as read|Got it|Close)/ })
    .first()
    .click();
  await page.waitForTimeout(1500);
  expect(waiting(hub)).toEqual([]);
  hub.close();
});
